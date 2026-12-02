import numpy as np
import pytest

from backend.regularize import promotion_decision
from backend.uncertainty import calibrate_oof, prediction_interval


def test_price_band_boundaries_use_original_log_target_and_pooled_errors():
    from backend.regularize import band_mask, pooled_band_mae
    y = np.log1p(np.array([1e6, 5e6, 20e6, 21e6]))
    assert band_mask(y, 5e6, 20e6).tolist() == [False, False, True, False]
    assert band_mask(y, 20e6, np.inf).tolist() == [False, False, False, True]
    assert pooled_band_mae([100., 900.], 10) == 100.


def test_saved_fold_membership_is_checked_before_reusing_incumbents():
    from sklearn.model_selection import KFold
    from backend.regularize import validate_fold_membership
    ids = np.arange(10)
    train_idx = np.arange(10)
    cv = KFold(5, shuffle=True, random_state=42)
    membership = {'holdout_test': ids.tolist()}
    for fold, (fit, _) in enumerate(cv.split(train_idx)):
        membership[f'train_oof_{fold}'] = ids[fit].tolist()
    validate_fold_membership(ids, train_idx, cv, membership)
    membership['train_oof_2'] = [999]
    with pytest.raises(ValueError, match='fold 2'):
        validate_fold_membership(ids, train_idx, cv, membership)


def test_multimetric_scoring_pools_price_errors_with_one_prediction():
    from backend.regularize import validation_scores
    class Estimator:
        calls = 0
        def predict(self, X):
            self.calls += 1
            return np.log1p(np.array([20e6, 20e6]))
    estimator = Estimator()
    result = validation_scores(estimator, None, np.log1p([20e6, 21e6]))
    assert estimator.calls == 1
    assert result['upper_mae'] == pytest.approx(0)
    assert result['elite_mae'] == pytest.approx(-1e6)
    assert result['mae_eur'] == pytest.approx(-5e5)


def test_fresh_training_invalidates_old_search_report_and_stamps_generation():
    from backend.training import generation_reports
    metadata = {'dataset_sha256': 'data123', 'artifact_sha256': {'best_model.joblib': 'model123'}, 'trained_at_utc': 'now'}
    report = generation_reports(None, metadata)['regularization_search.json']
    assert report['active'] is False
    assert report['dataset_sha256'] == 'data123'
    assert report['artifact_sha256']['best_model.joblib'] == 'model123'


def stats(rmse=.63, gap=.21, folds=None, mae=1e6, bands=None):
    return {'rmse_log': rmse, 'gap_log': gap, 'fold_rmse_log': folds or [rmse] * 5,
        'mae_eur': mae, 'band_mae_eur': bands or [1e5, 1e6, 4e6, 10e6]}


def test_smaller_gap_alone_cannot_promote_worse_validation():
    assert not promotion_decision(stats(rmse=.64, gap=.10), stats())['promote']


def test_consistent_validation_and_gap_improvements_can_promote():
    assert promotion_decision(stats(rmse=.62, gap=.15), stats())['promote']


def test_single_fold_or_price_band_regression_blocks_promotion():
    assert not promotion_decision(stats(rmse=.62, gap=.15, folds=[.60,.60,.65,.65,.60]), stats())['promote']
    assert not promotion_decision(stats(rmse=.62, gap=.15, bands=[1e5, 1e6, 4e6, 11e6]), stats())['promote']


def test_calibration_uses_finite_sample_order_statistic_and_log_scale():
    cal = calibrate_oof(np.arange(1.,11.), np.zeros(10), coverage=.8)
    assert cal['q_log'] == 9
    assert cal['n_calibration'] == 10
    interval = prediction_interval(np.log1p(100), {'q_log': np.log(2), 'coverage': .9, 'n_calibration': 100})
    assert interval['lower_eur'] == pytest.approx(49.5)
    assert interval['upper_eur'] == pytest.approx(201)


@pytest.mark.parametrize('actual,predicted', [([], []), ([1], [1,2]), ([np.nan], [1]), ([1], [np.inf])])
def test_calibration_rejects_invalid_samples(actual, predicted):
    with pytest.raises(ValueError):
        calibrate_oof(actual, predicted)


def test_interval_missing_calibration_and_extreme_prediction():
    assert prediction_interval(10, None) is None
    interval = prediction_interval(1e300, {'q_log': 1, 'coverage': .9, 'n_calibration': 100})
    assert 0 <= interval['lower_eur'] <= interval['upper_eur'] < np.inf
