"""Empirical OOF log-error ranges; these are not individual confidence guarantees."""
import math

import numpy as np


def calibrate_oof(actual_log, predicted_log, coverage=.9):
    actual = np.asarray(actual_log, dtype=float).reshape(-1)
    predicted = np.asarray(predicted_log, dtype=float).reshape(-1)
    if (not 0 < coverage < 1 or len(actual) == 0 or len(actual) != len(predicted)
            or not np.isfinite(actual).all() or not np.isfinite(predicted).all()):
        raise ValueError('Calibration needs matching, nonempty, finite samples and coverage between 0 and 1')
    errors = np.abs(actual - np.clip(predicted, 0, 20))
    rank = min(len(errors), math.ceil((len(errors) + 1) * coverage))
    q = float(np.partition(errors, rank - 1)[rank - 1])
    return {'q_log': q, 'coverage': float(coverage), 'n_calibration': len(errors),
        'method': 'train_oof_absolute_log_residual', 'source': 'train_oof_only',
        'interpretation': 'Empirical marginal OOF range; not guaranteed individual coverage. Tuning was not nested.'}


def prediction_interval(predicted_log, calibration):
    if calibration is None:
        return None
    q = float(calibration['q_log'])
    coverage = float(calibration['coverage'])
    if not np.isfinite(predicted_log) or not np.isfinite(q) or q < 0 or not 0 < coverage < 1:
        raise ValueError('Invalid empirical prediction range')
    center = float(np.clip(predicted_log, 0, 20))
    return {'lower_eur': float(np.expm1(np.clip(center - q, 0, 700))),
        'upper_eur': float(np.expm1(np.clip(center + q, 0, 700))),
        'coverage': coverage, 'n_calibration': int(calibration['n_calibration']),
        'method': 'train_oof_absolute_log_residual'}
