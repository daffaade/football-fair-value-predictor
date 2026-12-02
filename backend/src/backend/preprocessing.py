"""Train-fitted numeric preprocessing, shared by training and inference."""
import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.utils.validation import check_is_fitted


class NumericCleaner(TransformerMixin, BaseEstimator):
    def fit(self, X, y=None):
        self.feature_names_in_ = np.asarray(X.columns, dtype=object)
        values = np.asarray(X, dtype=float)
        values = np.where(np.isfinite(values), values, np.nan)
        self.medians_ = np.array([
            np.nanmedian(col) if np.isfinite(col).any() else 0.0
            for col in values.T
        ])
        self.caps_ = np.array([
            np.nanquantile(col, .99) if name.endswith('_per_90') and np.isfinite(col).any() else np.inf
            for name, col in zip(self.feature_names_in_, values.T)
        ])
        self.n_features_in_ = values.shape[1]
        return self

    def transform(self, X):
        check_is_fitted(self)
        values = np.asarray(X, dtype=float)
        return np.minimum(np.where(np.isfinite(values), values, self.medians_), self.caps_)

    def get_feature_names_out(self, input_features=None):
        check_is_fitted(self)
        return self.feature_names_in_
