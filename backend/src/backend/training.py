"""Reproducible CPU training. Run: python -m backend.training --raw-dir ../dataset/archive."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import tempfile
import shutil
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import KFold, RandomizedSearchCV, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBRegressor

from backend.config import REPO_ROOT
from backend.preprocessing import NumericCleaner
from backend.uncertainty import calibrate_oof

NUMERIC_FEATURES = ['age', 'height_in_cm', 'contract_months_left', 'total_minutes',
    'minutes_per_match', 'goals_per_90', 'assists_per_90', 'yellow_cards_per_90',
    'red_cards_per_90', 'international_caps', 'cl_appearances', 'el_appearances',
    'is_top5_league', 'club_national_team_players', 'club_stadium_seats',
    'club_foreigners_pct', 'recent_minutes', 'recent_goals_per_90',
    'recent_assists_per_90', 'recent_cl_appearances']
CATEGORICAL_FEATURES = ['position', 'foot', 'league_group']
FEATURE_COLS = NUMERIC_FEATURES + CATEGORICAL_FEATURES
LEAGUES = ['GB1', 'ES1', 'IT1', 'L1', 'FR1', 'NL1', 'PO1', 'BE1', 'TR1', 'RU1', 'SC1', 'GR1', 'DK1', 'UKR1']
SEED = 42
XGB_SEARCH_SPACE = {
    'model__max_depth': [3, 4, 5], 'model__min_child_weight': [20, 30, 50],
    'model__reg_alpha': [.5, 1., 2.], 'model__reg_lambda': [5., 10., 20.],
    'model__n_estimators': [450, 600, 800, 1000], 'model__learning_rate': [.03, .05, .07],
    'model__subsample': [.8, .9], 'model__colsample_bytree': [.7, .8],
}


def publish_artifacts(pairs: list[tuple[Path, Path]]) -> None:
    """Restore previously installed files if replacing an artifact fails."""
    with tempfile.TemporaryDirectory(dir=pairs[0][0].parent) as recovery:
        backups = {}
        for index, (_, target) in enumerate(pairs):
            if target.exists():
                backup = Path(recovery) / str(index)
                shutil.copy2(target, backup)
                backups[target] = backup
        installed = []
        try:
            for source, target in pairs:
                os.replace(source, target)
                installed.append(target)
        except BaseException:
            for target in reversed(installed):
                if target in backups:
                    os.replace(backups[target], target)
                else:
                    target.unlink(missing_ok=True)
            raise


def load_raw_tables(raw_dir: Path) -> dict[str, pd.DataFrame]:
    tables = {}
    for name in ['players', 'appearances', 'clubs', 'competitions', 'player_valuations']:
        tables['valuations' if name == 'player_valuations' else name] = pd.read_csv(raw_dir / f'{name}.csv', low_memory=False)
    return tables


def build_player_level_dataset(tables: dict[str, pd.DataFrame]) -> pd.DataFrame:
    players = tables['players'].copy()
    vals = tables['valuations'].copy()
    vals['date'] = pd.to_datetime(vals['date'], errors='coerce')
    vals = vals.dropna(subset=['date', 'market_value_in_eur'])
    latest = vals.sort_values('date', kind='stable').drop_duplicates('player_id', keep='last')
    latest = latest[['player_id', 'date', 'market_value_in_eur', 'current_club_id',
        'current_club_name', 'player_club_domestic_competition_id']].rename(columns={
            'date': 'latest_valuation_date', 'player_club_domestic_competition_id': 'current_club_domestic_competition_id'})
    apps = tables['appearances'].merge(latest[['player_id', 'latest_valuation_date']], on='player_id', how='inner')
    apps['date'] = pd.to_datetime(apps['date'], errors='coerce')
    excluded = int((apps['date'] > apps['latest_valuation_date']).sum())
    apps = apps[apps['date'] <= apps['latest_valuation_date']].copy()
    apps['is_cl'] = (apps['competition_id'] == 'CL').astype(int)
    apps['is_el'] = (apps['competition_id'] == 'EL').astype(int)
    agg = apps.groupby('player_id', as_index=False).agg(
        total_matches=('appearance_id', 'count'), total_minutes=('minutes_played', 'sum'),
        total_goals=('goals', 'sum'), total_assists=('assists', 'sum'),
        total_yellow_cards=('yellow_cards', 'sum'), total_red_cards=('red_cards', 'sum'),
        cl_appearances=('is_cl', 'sum'), el_appearances=('is_el', 'sum'))
    recent = apps[(apps['latest_valuation_date'] - apps['date']).dt.days <= 365]
    recent = recent.groupby('player_id', as_index=False).agg(
        recent_minutes=('minutes_played', 'sum'), recent_goals=('goals', 'sum'),
        recent_assists=('assists', 'sum'), recent_cl_appearances=('is_cl', 'sum'))
    clubs = tables['clubs'][['club_id', 'national_team_players', 'stadium_seats', 'foreigners_percentage']].rename(columns={
        'club_id': 'current_club_id', 'national_team_players': 'club_national_team_players',
        'stadium_seats': 'club_stadium_seats', 'foreigners_percentage': 'club_foreigners_pct'})
    merged = (players.drop(columns=['market_value_in_eur', 'current_club_id', 'current_club_name',
        'current_club_domestic_competition_id'], errors='ignore')
        .merge(latest, on='player_id', how='inner', validate='one_to_one')
        .merge(agg, on='player_id', how='left', validate='one_to_one')
        .merge(recent, on='player_id', how='left', validate='one_to_one')
        .merge(clubs, on='current_club_id', how='left', validate='many_to_one'))
    merged.attrs['post_valuation_appearances_excluded'] = excluded
    return merged


def clean_and_engineer_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df['date_of_birth'] = pd.to_datetime(df['date_of_birth'], errors='coerce')
    df = df[(df['last_season'] >= 2024) & (df['market_value_in_eur'] > 0)
        & df['date_of_birth'].notna() & df['position'].notna()
        & (df['position'] != 'Missing') & (df['total_minutes'].fillna(0) >= 270)].copy()
    ref = df['latest_valuation_date']
    df['age'] = ((ref - df['date_of_birth']).dt.days / 365.25).clip(15, 45)
    df['contract_months_left'] = ((pd.to_datetime(df['contract_expiration_date'], errors='coerce') - ref).dt.days / 30.44).clip(0, 72)
    df['height_in_cm'] = df['height_in_cm'].clip(155, 210)
    df['minutes_per_match'] = (df['total_minutes'] / df['total_matches'].clip(lower=1)).clip(0, 120)
    for source, target in [('goals', 'goals'), ('assists', 'assists'), ('yellow_cards', 'yellow_cards'), ('red_cards', 'red_cards')]:
        df[f'{target}_per_90'] = df[f'total_{source}'].fillna(0) / (df['total_minutes'] / 90)
    for col in ['recent_minutes', 'recent_goals', 'recent_assists', 'recent_cl_appearances', 'international_caps', 'cl_appearances', 'el_appearances']:
        df[col] = df[col].fillna(0)
    for metric in ['goals', 'assists']:
        denominator = (df['recent_minutes'] / 90).where(df['recent_minutes'] >= 90)
        df[f'recent_{metric}_per_90'] = (df[f'recent_{metric}'] / denominator).fillna(0)
    df['is_top5_league'] = df['current_club_domestic_competition_id'].isin(LEAGUES[:5]).astype(int)
    df['league_group'] = df['current_club_domestic_competition_id'].where(df['current_club_domestic_competition_id'].isin(LEAGUES), 'Other')
    df['foot'] = df['foot'].fillna('unknown')
    df['current_club_name'] = df['current_club_name'].fillna('Unknown')
    df['log_market_value'] = np.log1p(df['market_value_in_eur'])
    return df.reset_index(drop=True)


def make_pipeline(name: str) -> Pipeline:
    numeric_steps = [('clean', NumericCleaner())]
    if name == 'Linear Regression':
        numeric_steps.append(('scale', StandardScaler()))
    prep = ColumnTransformer([
        ('num', Pipeline(numeric_steps), NUMERIC_FEATURES),
        ('cat', OneHotEncoder(handle_unknown='ignore', sparse_output=False, drop='first' if name == 'Linear Regression' else None), CATEGORICAL_FEATURES)])
    model = {'Linear Regression': LinearRegression(),
        'Random Forest': RandomForestRegressor(random_state=SEED, n_jobs=1),
        'XGBoost': XGBRegressor(random_state=SEED, n_jobs=1, tree_method='hist')}[name]
    return Pipeline([('preprocessor', prep), ('model', model)])


def metrics(name, pipe, X_train, y_train, X_test, y_test):
    train_log, test_log = pipe.predict(X_train), pipe.predict(X_test)
    train_eur, test_eur = np.expm1(np.clip(train_log, 0, 20)), np.expm1(np.clip(test_log, 0, 20))
    train_r2, test_r2 = r2_score(y_train, train_log), r2_score(y_test, test_log)
    return {'Model': name, 'Train_R2_Log': train_r2, 'R2_Log': test_r2,
        'Overfit_Gap_Log': train_r2 - test_r2, 'RMSE_Log': root_mean_squared_error(y_test, test_log),
        'MAE_Log': mean_absolute_error(y_test, test_log), 'Train_R2_EUR': r2_score(np.expm1(y_train), train_eur),
        'R2_EUR': r2_score(np.expm1(y_test), test_eur),
        'RMSE_EUR': root_mean_squared_error(np.expm1(y_test), test_eur),
        'MAE_EUR': mean_absolute_error(np.expm1(y_test), test_eur)}


def generation_reports(extra_reports, metadata):
    reports = dict(extra_reports or {})
    reports.setdefault('regularization_search.json', {'active': False, 'reason': 'Fresh training has no incumbent regularization experiment'})
    return {name: {**report, 'dataset_sha256': metadata['dataset_sha256'],
        'artifact_sha256': metadata['artifact_sha256'], 'trained_at_utc': metadata['trained_at_utc']}
        for name, report in reports.items()}


def export_bundle(df, models, bundles, sources, predictions, metadata, extra_reports=None):
    best_name = metadata['best_model_name']
    # Export original engineered features; only fill missing entries for API records using that row's fitted training fold.
    export = df[['player_id', 'name', 'current_club_name', 'last_season'] + FEATURE_COLS +
        ['market_value_in_eur', 'log_market_value', 'latest_valuation_date', 'image_url']].copy()
    for source, bundle in bundles.items():
        mask = sources == source
        cleaner = bundle[best_name].named_steps['preprocessor'].named_transformers_['num'].named_steps['clean']
        values = export.loc[mask, NUMERIC_FEATURES].to_numpy(dtype=float)
        export.loc[mask, NUMERIC_FEATURES] = np.where(np.isfinite(values), values, cleaner.medians_)
    export['prediction_source'] = sources
    export['scouting_value_eur'] = predictions
    # Stage every output first; validation happens before existing artifacts are replaced.
    with tempfile.TemporaryDirectory(dir=REPO_ROOT) as stage:
        stage = Path(stage)
        artifacts = {'best_model.joblib': models[best_name], 'all_models.joblib': models,
            'preprocessor.joblib': models[best_name].named_steps['preprocessor'],
            'model_metadata.joblib': metadata, 'scouting_models.joblib': bundles}
        for name, value in artifacts.items():
            joblib.dump(value, stage / name, compress=3)
        export.to_csv(stage / 'players_clean.csv', index=False, lineterminator='\n')
        assert np.isfinite(export[FEATURE_COLS[:20]].to_numpy(dtype=float)).all()
        for source, group in export.groupby('prediction_source'):
            assert not set(group.player_id) & set(metadata['scouting_training_player_ids'][source])
        data_hash = hashlib.sha256((stage / 'players_clean.csv').read_bytes()).hexdigest()
        metadata['dataset_sha256'] = data_hash
        metadata['artifact_sha256'] = {name: hashlib.sha256((stage / name).read_bytes()).hexdigest()
            for name in artifacts if name != 'model_metadata.joblib'}
        joblib.dump(metadata, stage / 'model_metadata.joblib', compress=3)
        reports = generation_reports(extra_reports, metadata)
        for name, report in reports.items():
            (stage / name).write_text(json.dumps(report, indent=2), encoding='utf-8')
        summary = {k: v for k, v in metadata.items() if k != 'scouting_training_player_ids'}
        (stage / 'training_report.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
        (REPO_ROOT / 'models').mkdir(exist_ok=True)
        (REPO_ROOT / 'dataset/processed').mkdir(parents=True, exist_ok=True)
        pairs = [(stage / name, REPO_ROOT / 'models' / name)
            for name in artifacts if name != 'model_metadata.joblib']
        pairs.extend([(stage / 'players_clean.csv', REPO_ROOT / 'dataset/processed/players_clean.csv'),
            (stage / 'training_report.json', REPO_ROOT / 'models/training_report.json'),
            (stage / 'model_metadata.joblib', REPO_ROOT / 'models/model_metadata.joblib')])
        pairs[-1:-1] = [(stage / name, REPO_ROOT / 'models' / name) for name in reports]
        publish_artifacts(pairs)
    print(json.dumps(summary, indent=2), flush=True)
    return metadata


def train(raw_dir: Path, jobs: int = 2, rf_trials: int = 20, xgb_trials: int = 25) -> dict:
    print('Loading raw CSVs...', flush=True)
    tables = load_raw_tables(raw_dir)
    raw = build_player_level_dataset(tables)
    excluded = raw.attrs['post_valuation_appearances_excluded']
    df = clean_and_engineer_features(raw)
    del raw, tables
    X, y = df[FEATURE_COLS], df['log_market_value']
    train_idx, test_idx = train_test_split(np.arange(len(df)), test_size=.2, random_state=SEED)
    X_train, y_train = X.iloc[train_idx], y.iloc[train_idx]
    X_test, y_test = X.iloc[test_idx], y.iloc[test_idx]
    cv = KFold(n_splits=5, shuffle=True, random_state=SEED)
    print(f'Players={len(df)}, train={len(train_idx)}, test={len(test_idx)}, future appearances excluded={excluded}', flush=True)
    params = {
        'Random Forest': {'model__n_estimators': [150, 200, 300], 'model__max_depth': [8, 10, 12, 14, 16],
            'model__min_samples_leaf': [4, 6, 8, 10, 15], 'model__min_samples_split': [8, 12, 20],
            'model__max_features': [.4, .5, .6, .7, 'sqrt']},
        'XGBoost': XGB_SEARCH_SPACE}
    models, best_params, cv_rmse = {}, {}, {}
    for name in ['Linear Regression', 'Random Forest', 'XGBoost']:
        print(f'Training/tuning {name}...', flush=True)
        pipe = make_pipeline(name)
        if name == 'Linear Regression':
            cv_rmse[name] = float(-cross_val_score(pipe, X_train, y_train, cv=cv, scoring='neg_root_mean_squared_error', n_jobs=jobs).mean())
            models[name] = pipe.fit(X_train, y_train)
        else:
            search = RandomizedSearchCV(pipe, params[name], n_iter=rf_trials if name == 'Random Forest' else xgb_trials,
                cv=cv, scoring='neg_root_mean_squared_error', n_jobs=jobs, pre_dispatch=jobs, random_state=SEED, refit=True, error_score='raise')
            search.fit(X_train, y_train)
            models[name], best_params[name], cv_rmse[name] = search.best_estimator_, search.best_params_, float(-search.best_score_)
        print(f'{name}: train CV log RMSE={cv_rmse[name]:.6f}', flush=True)
    best_name = min(cv_rmse, key=cv_rmse.get)
    print(f'Selected {best_name} using train CV only. Evaluating held-out test...', flush=True)
    evaluation = [metrics(name, pipe, X_train, y_train, X_test, y_test) for name, pipe in models.items()]
    bundles = {'holdout_test': models}
    sources = np.full(len(df), 'holdout_test', dtype=object)
    predictions = np.empty(len(df), dtype=float)
    predictions[test_idx] = np.expm1(np.clip(models[best_name].predict(X_test), 0, 20))
    membership = {}
    # Train players receive out-of-fold predictions; holdout players always use the untouched train model.
    for fold, (fit_pos, val_pos) in enumerate(cv.split(X_train)):
        key = f'train_oof_{fold}'
        fit_idx, val_idx = train_idx[fit_pos], train_idx[val_pos]
        print(f'Fitting scouting bundle {fold + 1}/5...', flush=True)
        bundles[key] = {name: clone(pipe).fit(X.iloc[fit_idx], y.iloc[fit_idx]) for name, pipe in models.items()}
        sources[val_idx] = key
        predictions[val_idx] = np.expm1(np.clip(bundles[key][best_name].predict(X.iloc[val_idx]), 0, 20))
        membership[key] = df.iloc[fit_idx]['player_id'].astype(int).tolist()
    membership['holdout_test'] = df.iloc[train_idx]['player_id'].astype(int).tolist()
    metadata = {'best_model_name': best_name, 'numeric_features': NUMERIC_FEATURES,
        'categorical_features': CATEGORICAL_FEATURES, 'feature_cols': FEATURE_COLS,
        'evaluation_metrics': evaluation, 'best_params': best_params, 'cv_rmse_log': cv_rmse,
        'selection_metric': '5-fold train CV RMSE (log)', 'random_state': SEED,
        'train_players': len(train_idx), 'test_players': len(test_idx), 'total_players': len(df),
        'trained_at_utc': datetime.now(timezone.utc).isoformat(),
        'post_valuation_appearances_excluded': excluded,
        'scouting_training_player_ids': membership,
        'uncertainty_calibration': calibrate_oof(y_train, np.log1p(predictions[train_idx])),
        'limitations': ['Club identity and league come from the dated valuation; club statistics, contract and international caps remain current snapshots.',
            'OOF scoring excludes the player from fitting; hyperparameters were selected on the overall training partition.',
            'Undervalued is a model signal relative to Transfermarkt, not proof of investment value.']}
    return export_bundle(df, models, bundles, sources, predictions, metadata)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raw-dir', type=Path, default=REPO_ROOT / 'dataset/archive')
    parser.add_argument('--jobs', type=int, default=2)
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error('--jobs must be positive')
    train(args.raw_dir.resolve(), jobs=args.jobs)


if __name__ == '__main__':
    main()
