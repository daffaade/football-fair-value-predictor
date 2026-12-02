"""Compare stronger regularization on train CV; publish only after a declared promotion gate."""
from __future__ import annotations

import argparse
import copy
import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.metrics import root_mean_squared_error
from sklearn.model_selection import KFold, RandomizedSearchCV, train_test_split

from backend.config import REPO_ROOT
from backend.training import (FEATURE_COLS, SEED, XGB_SEARCH_SPACE, build_player_level_dataset,
    clean_and_engineer_features, export_bundle, load_raw_tables, metrics)
from backend.uncertainty import calibrate_oof


def promotion_decision(candidate, baseline):
    reasons = []
    if candidate['rmse_log'] > baseline['rmse_log'] - .001:
        reasons.append('CV log RMSE improvement is below 0.001')
    if sum(c < b for c, b in zip(candidate['fold_rmse_log'], baseline['fold_rmse_log'])) < 4:
        reasons.append('Fewer than 4 of 5 validation folds improve')
    if candidate['gap_log'] > baseline['gap_log'] - .01:
        reasons.append('Validation/train RMSE gap improvement is below 0.01')
    if candidate['mae_eur'] > baseline['mae_eur'] * 1.01:
        reasons.append('Overall Euro MAE worsens by more than 1%')
    if any(c > b * 1.05 for c, b in zip(candidate['band_mae_eur'], baseline['band_mae_eur'])):
        reasons.append('A price-band Euro MAE worsens by more than 5%')
    return {'promote': not reasons, 'reasons': reasons}


def band_mask(y_log, low, high):
    # Compare before expm1: exactly EUR20M must stay in the <=20M band.
    values = np.asarray(y_log, dtype=float)
    return (values > np.log1p(low)) & (values <= np.log1p(high))


def pooled_band_mae(fold_error_sums, population):
    if population <= 0:
        raise ValueError('Each price band must contain training players')
    return float(np.sum(fold_error_sums) / population)


BAND_KEYS = ['low_mae', 'middle_mae', 'upper_mae', 'elite_mae']
BAND_BOUNDS = [(0, 1e6), (1e6, 5e6), (5e6, 20e6), (20e6, np.inf)]


def validation_scores(estimator, X, y):
    actual_log = np.asarray(y, dtype=float)
    predicted_log = np.asarray(estimator.predict(X), dtype=float)
    errors = np.abs(np.expm1(actual_log) - np.expm1(np.clip(predicted_log, 0, 20)))
    result = {'rmse_log': -root_mean_squared_error(actual_log, predicted_log), 'mae_eur': -float(errors.mean())}
    result.update({key: -float(errors[band_mask(actual_log, low, high)].sum())
        for key, (low, high) in zip(BAND_KEYS, BAND_BOUNDS)})
    return result


def validate_fold_membership(player_ids, train_idx, cv, membership):
    if set(player_ids[train_idx]) != set(membership['holdout_test']):
        raise ValueError('Raw dataset does not match the incumbent training partition')
    for fold, (fit, _) in enumerate(cv.split(train_idx)):
        if set(player_ids[train_idx[fit]]) != set(membership[f'train_oof_{fold}']):
            raise ValueError(f'Raw dataset does not match incumbent fold {fold}')


def cv_stats(fold_train_rmse, fold_val_rmse, mae_eur, bands):
    return {'rmse_log': float(np.mean(fold_val_rmse)),
        'gap_log': float(np.mean(fold_val_rmse) - np.mean(fold_train_rmse)),
        'train_rmse_log': float(np.mean(fold_train_rmse)),
        'fold_rmse_log': [float(v) for v in fold_val_rmse],
        'mae_eur': float(mae_eur), 'band_mae_eur': [float(v) for v in bands]}


def run(raw_dir: Path, trials=32, jobs=2, focused=False):
    scratch = REPO_ROOT / '.superpowers/regularization'
    scratch.mkdir(parents=True, exist_ok=True)
    print('Reconstructing raw features; holding out the original test players...', flush=True)
    df = clean_and_engineer_features(build_player_level_dataset(load_raw_tables(raw_dir)))
    models = joblib.load(REPO_ROOT / 'models/all_models.joblib')
    bundles = joblib.load(REPO_ROOT / 'models/scouting_models.joblib')
    metadata = joblib.load(REPO_ROOT / 'models/model_metadata.joblib')
    train_idx, test_idx = train_test_split(np.arange(len(df)), test_size=.2, random_state=SEED)
    exported = pd.read_csv(REPO_ROOT / 'dataset/processed/players_clean.csv')
    if list(df.player_id) != list(exported.player_id):
        raise ValueError('Raw player order changed; retrain the complete baseline first')
    for column in metadata['numeric_features'] + ['market_value_in_eur']:
        present = df[column].notna()
        if not np.allclose(df.loc[present, column], exported.loc[present, column], rtol=1e-10, atol=1e-8):
            raise ValueError(f'Raw feature/target changed: {column}; retrain the complete baseline first')
    for column in metadata['categorical_features']:
        if list(df[column].astype(str)) != list(exported[column].astype(str)):
            raise ValueError(f'Raw category changed: {column}; retrain the complete baseline first')
    X, y = df[FEATURE_COLS], df.log_market_value
    X_train, y_train = X.iloc[train_idx], y.iloc[train_idx]
    cv = KFold(n_splits=5, shuffle=True, random_state=SEED)
    validate_fold_membership(df.player_id.to_numpy(), train_idx, cv, metadata['scouting_training_player_ids'])
    populations = [int(band_mask(y_train, low, high).sum()) for low, high in BAND_BOUNDS]
    fold_lengths = [len(val) for _, val in cv.split(X_train)]
    base_train, base_val, base_mae, base_bands = [], [], [], []
    for fold, (fit, val) in enumerate(cv.split(X_train)):
        pipe = bundles[f'train_oof_{fold}']['XGBoost']
        fit_scores = validation_scores(pipe, X_train.iloc[fit], y_train.iloc[fit])
        val_scores = validation_scores(pipe, X_train.iloc[val], y_train.iloc[val])
        base_train.append(-fit_scores['rmse_log'])
        base_val.append(-val_scores['rmse_log'])
        base_mae.append(-val_scores['mae_eur'])
        base_bands.append([-val_scores[key] for key in BAND_KEYS])
    baseline = cv_stats(base_train, base_val, np.average(base_mae, weights=fold_lengths),
        [pooled_band_mae(np.array(base_bands)[:, i], populations[i]) for i in range(4)])
    if abs(baseline['rmse_log'] - metadata['cv_rmse_log']['XGBoost']) > 1e-7:
        raise ValueError('Reconstructed baseline CV score does not match saved metadata')
    print('BASELINE_CV', json.dumps(baseline), flush=True)
    space = dict(XGB_SEARCH_SPACE)
    if focused:
        # Preserve adequate capacity while testing stronger regularization around the incumbent depth.
        space.update({'model__max_depth': [5, 6], 'model__n_estimators': [600, 800, 1000], 'model__learning_rate': [.02, .03]})
    search = RandomizedSearchCV(clone(models['XGBoost']), space,
        n_iter=trials, cv=cv, scoring=validation_scores, refit=False, return_train_score=True,
        n_jobs=jobs, pre_dispatch=jobs, random_state=SEED + int(focused), error_score='raise', verbose=2)
    search.fit(X_train, y_train)
    results = search.cv_results_
    candidates = []
    for i, params in enumerate(results['params']):
        train_scores = [-float(results[f'split{fold}_train_rmse_log'][i]) for fold in range(5)]
        val_scores = [-float(results[f'split{fold}_test_rmse_log'][i]) for fold in range(5)]
        mae = np.average([-float(results[f'split{fold}_test_mae_eur'][i]) for fold in range(5)], weights=fold_lengths)
        band_maes = [pooled_band_mae([-float(results[f'split{fold}_test_{key}'][i]) for fold in range(5)], population)
            for key, population in zip(BAND_KEYS, populations)]
        stats = cv_stats(train_scores, val_scores, mae, band_maes)
        candidates.append({'params': params, 'cv': stats, **promotion_decision(stats, baseline)})
    candidates.sort(key=lambda row: row['cv']['rmse_log'])
    qualified = [row for row in candidates if row['promote']]
    selected = qualified[0] if qualified else None
    # This decision is final before any candidate is evaluated on holdout.
    decision = {'promoted': selected is not None, 'baseline_cv': baseline,
        'selected_cv': selected['cv'] if selected else baseline,
        'selected_params': selected['params'] if selected else metadata['best_params']['XGBoost'],
        'trials': trials, 'eligible_candidates': len(qualified),
        'gate': 'CV RMSE -0.001; >=4/5 folds improve; gap -0.01; MAE <=+1%; each price band <=+5%',
        'decision_source': 'train_cv_only', 'decided_at_utc': datetime.now(timezone.utc).isoformat()}
    screening = None
    screening_path = scratch / 'screening_cv_only.json'
    if focused and screening_path.exists():
        screening = json.loads(screening_path.read_text(encoding='utf-8'))
        if abs(screening['baseline_cv']['rmse_log'] - baseline['rmse_log']) > 1e-7:
            raise ValueError('Screening experiment does not match the current baseline')
    decision['phase'] = 'focused' if focused else 'screening'
    decision['screening_trials'] = screening['trials'] if screening else 0
    decision['total_trials'] = trials + decision['screening_trials']
    (scratch / 'selection_decision.json').write_text(json.dumps(decision, indent=2), encoding='utf-8')
    print('LOCKED_TRAIN_ONLY_DECISION', json.dumps(decision), flush=True)
    if selected:
        models['XGBoost'] = clone(models['XGBoost']).set_params(**selected['params']).fit(X_train, y_train)
        metadata['best_params']['XGBoost'] = selected['params']
        metadata['cv_rmse_log']['XGBoost'] = selected['cv']['rmse_log']
        metadata['trained_at_utc'] = datetime.now(timezone.utc).isoformat()
        for fold, (fit, val) in enumerate(cv.split(X_train)):
            print(f'Refitting promoted XGBoost OOF fold {fold + 1}/5', flush=True)
            bundles[f'train_oof_{fold}']['XGBoost'] = clone(models['XGBoost']).fit(X_train.iloc[fit], y_train.iloc[fit])
    bundles['holdout_test'] = models
    best_name = min(metadata['cv_rmse_log'], key=metadata['cv_rmse_log'].get)
    metadata['best_model_name'] = best_name
    sources = np.full(len(df), 'holdout_test', dtype=object)
    logs = np.empty(len(df))
    logs[test_idx] = models[best_name].predict(X.iloc[test_idx])
    for fold, (_, val) in enumerate(cv.split(X_train)):
        source = f'train_oof_{fold}'
        indices = train_idx[val]
        sources[indices] = source
        logs[indices] = bundles[source][best_name].predict(X.iloc[indices])
    metadata['uncertainty_calibration'] = calibrate_oof(y_train, logs[train_idx])
    previous_metrics = copy.deepcopy(metadata['evaluation_metrics'])
    metadata['evaluation_metrics'] = [metrics(name, pipe, X_train, y_train, X.iloc[test_idx], y.iloc[test_idx]) for name, pipe in models.items()]
    cal = metadata['uncertainty_calibration']
    lower = np.expm1(np.maximum(0, np.clip(logs[test_idx], 0, 20) - cal['q_log']))
    upper = np.expm1(np.clip(logs[test_idx], 0, 20) + cal['q_log'])
    actual = np.expm1(np.asarray(y.iloc[test_idx], dtype=float))
    decision['holdout_before'] = next(row for row in previous_metrics if row['Model'] == 'XGBoost')
    decision['holdout_after'] = next(row for row in metadata['evaluation_metrics'] if row['Model'] == 'XGBoost')
    decision['holdout_empirical_coverage'] = float(((actual >= lower) & (actual <= upper)).mean())
    decision['holdout_coverage_used_for_selection'] = False
    metadata['regularization_summary'] = decision
    metadata['calibrated_at_utc'] = datetime.now(timezone.utc).isoformat()
    report = {'active': True, 'decision': decision, 'candidates': candidates, 'uncertainty_calibration': cal,
        'screening_train_cv_only': screening,
        'limitations': ['Candidate gate and hyperparameters use the same train CV: not nested CV.',
            'Holdout already inspected in earlier diagnostics; it is not a newly collected external dataset.',
            'Global empirical calibration does not guarantee conditional coverage for individual players or price groups.']}
    export_bundle(df, models, bundles, sources, np.expm1(np.clip(logs, 0, 20)), metadata,
        extra_reports={'regularization_search.json': report})
    print('EXPORTED', json.dumps(decision), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raw-dir', type=Path, default=REPO_ROOT / 'dataset/archive')
    parser.add_argument('--trials', type=int, default=32)
    parser.add_argument('--jobs', type=int, default=2)
    parser.add_argument('--focused', action='store_true', help='Test depth 5/6 with stronger regularization after screening')
    args = parser.parse_args()
    if args.trials < 1 or args.jobs < 1:
        parser.error('--trials and --jobs must be positive')
    run(args.raw_dir.resolve(), args.trials, args.jobs, args.focused)


if __name__ == '__main__':
    main()
