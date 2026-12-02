"""Verify the exported dataset, scoring models and holdout report as one bundle."""
import hashlib
import json

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.metrics import r2_score, root_mean_squared_error

from backend.config import DATA_PATH, MODELS_DIR, REPO_ROOT
from backend.services.predictor import FairValueService, dataset_sha256_matches
from backend.uncertainty import calibrate_oof


@pytest.fixture(scope='module')
def artifacts():
    return pd.read_csv(DATA_PATH), joblib.load(MODELS_DIR / 'model_metadata.joblib'), joblib.load(MODELS_DIR / 'scouting_models.joblib')


def test_every_player_is_excluded_from_its_scoring_model_and_scores_match(artifacts):
    df, metadata, bundles = artifacts
    assert dataset_sha256_matches(DATA_PATH, metadata['dataset_sha256'])
    assert len(df) == metadata['total_players']
    assert set(df.prediction_source) == {'holdout_test', *(f'train_oof_{i}' for i in range(5))}
    assert np.isfinite(df[metadata['numeric_features']].to_numpy(dtype=float)).all()
    assert not df.player_id.duplicated().any()
    for source, group in df.groupby('prediction_source'):
        assert not set(group.player_id) & set(metadata['scouting_training_player_ids'][source])
        pipe = bundles[source][metadata['best_model_name']]
        expected = np.expm1(np.clip(pipe.predict(group[metadata['feature_cols']]), 0, 20))
        np.testing.assert_allclose(group.scouting_value_eur, expected, rtol=1e-6)


def test_mixed_model_generation_is_rejected_before_loading(tmp_path):
    joblib.dump({'artifact_sha256': {'best_model.joblib': 'wrong'}}, tmp_path / 'model_metadata.joblib')
    (tmp_path / 'best_model.joblib').write_text('different generation')
    with pytest.raises(ValueError, match='checksum mismatch'):
        FairValueService().load(tmp_path, tmp_path / 'irrelevant.csv')


def test_dataset_sha256_matches_tolerates_line_endings_and_rejects_changes(tmp_path):
    lf_bytes = b'player_id,name\n1,Kylian\n2,Luka\n'
    crlf_bytes = b'player_id,name\r\n1,Kylian\r\n2,Luka\r\n'
    lf_hash = hashlib.sha256(lf_bytes).hexdigest()
    crlf_hash = hashlib.sha256(crlf_bytes).hexdigest()

    lf_file = tmp_path / 'players_lf.csv'
    lf_file.write_bytes(lf_bytes)
    assert dataset_sha256_matches(lf_file, lf_hash)
    assert dataset_sha256_matches(lf_file, crlf_hash)

    crlf_file = tmp_path / 'players_crlf.csv'
    crlf_file.write_bytes(crlf_bytes)
    assert dataset_sha256_matches(crlf_file, crlf_hash)
    assert dataset_sha256_matches(crlf_file, lf_hash)

    modified_file = tmp_path / 'players_modified.csv'
    modified_file.write_bytes(b'player_id,name\n1,Kylian\n2,Luka!\n')
    assert not dataset_sha256_matches(modified_file, lf_hash)
    assert not dataset_sha256_matches(modified_file, crlf_hash)

    for name in ('best_model.joblib', 'all_models.joblib', 'preprocessor.joblib'):
        joblib.dump({}, tmp_path / name)
    joblib.dump({'dataset_sha256': crlf_hash}, tmp_path / 'model_metadata.joblib')
    with pytest.raises(ValueError, match='Dataset does not match trained artifacts'):
        FairValueService().load(tmp_path, modified_file)


@pytest.mark.skipif(not (REPO_ROOT / 'dataset/archive/player_valuations.csv').exists(), reason='Raw CSVs are optional for inference')
def test_exported_target_date_club_and_league_match_dated_valuation(artifacts):
    df, metadata, _ = artifacts
    from backend.training import LEAGUES
    vals = pd.read_csv(REPO_ROOT / 'dataset/archive/player_valuations.csv')
    vals['date'] = pd.to_datetime(vals['date'], errors='coerce')
    latest = vals.dropna(subset=['date', 'market_value_in_eur']).sort_values('date', kind='stable').drop_duplicates('player_id', keep='last').set_index('player_id')
    expected = latest.loc[df.player_id]
    assert list(df.current_club_name) == list(expected.current_club_name.fillna('Unknown'))
    league = expected.player_club_domestic_competition_id.where(expected.player_club_domestic_competition_id.isin(LEAGUES), 'Other')
    assert list(df.league_group) == list(league)
    np.testing.assert_allclose(df.market_value_in_eur, expected.market_value_in_eur)
    assert list(pd.to_datetime(df.latest_valuation_date)) == list(expected.date)


def test_holdout_metrics_and_winner_are_reproducible(artifacts):
    df, metadata, bundles = artifacts
    assert metadata['best_model_name'] == min(metadata['cv_rmse_log'], key=metadata['cv_rmse_log'].get)
    holdout = df[df.prediction_source == 'holdout_test']
    assert len(holdout) == metadata['test_players']
    for row in metadata['evaluation_metrics']:
        predicted = np.expm1(np.clip(bundles['holdout_test'][row['Model']].predict(holdout[metadata['feature_cols']]), 0, 20))
        actual = holdout.market_value_in_eur.to_numpy(dtype=float)
        assert r2_score(actual, predicted) == pytest.approx(row['R2_EUR'], abs=1e-8)
        assert root_mean_squared_error(actual, predicted) == pytest.approx(row['RMSE_EUR'], rel=1e-7)


def test_calibration_is_reproducible_from_train_oof_only(artifacts):
    df, metadata, _ = artifacts
    train = df[df.prediction_source.str.startswith('train_oof_')]
    cal = metadata['uncertainty_calibration']
    expected = calibrate_oof(train.log_market_value, np.log1p(train.scouting_value_eur), coverage=cal['coverage'])
    assert cal['source'] == 'train_oof_only'
    assert cal['n_calibration'] == len(train) == metadata['train_players']
    assert cal['q_log'] == pytest.approx(expected['q_log'], abs=1e-6)


def test_promotion_report_passes_declared_train_only_gate(artifacts):
    from backend.regularize import promotion_decision
    _, metadata, _ = artifacts
    report = metadata.get('regularization_summary')
    if report is None:
        pytest.skip('Full fresh training does not compare against an incumbent')
    assert report['decision_source'] == 'train_cv_only'
    if report['promoted']:
        assert promotion_decision(report['selected_cv'], report['baseline_cv'])['promote']
    assert report['holdout_coverage_used_for_selection'] is False


def test_search_report_belongs_to_current_model_generation(artifacts):
    _, metadata, _ = artifacts
    report = json.loads((MODELS_DIR / 'regularization_search.json').read_text(encoding='utf-8'))
    assert report['dataset_sha256'] == metadata['dataset_sha256']
    assert report['artifact_sha256'] == metadata['artifact_sha256']
    assert report['active'] == (metadata.get('regularization_summary') is not None)


def test_all_scoring_sources_have_matching_prediction_comparison_and_shap(artifacts):
    df, metadata, _ = artifacts
    service = FairValueService()
    service.load(MODELS_DIR, DATA_PATH)
    for _, group in df.groupby('prediction_source'):
        result = service.predict_player(int(group.iloc[0].player_id))
        prediction = result.prediction
        assert prediction.predicted_value_eur == pytest.approx(result.player.predicted_value_eur, rel=1e-6)
        assert prediction.prediction_source == result.player.prediction_source
        best = next(c for c in prediction.model_comparisons if c.model_name == metadata['best_model_name'])
        assert best.predicted_value_eur == prediction.predicted_value_eur
        assert len(prediction.shap.contributions) == 23
        total = prediction.shap.base_value_log + sum(c.shap_value for c in prediction.shap.contributions)
        assert total == pytest.approx(prediction.predicted_log_value, abs=.001)
