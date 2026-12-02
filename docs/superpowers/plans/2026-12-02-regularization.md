# Regularization and valuation uncertainty implementation plan

**Goal:** Reduce XGBoost generalization gap without sacrificing validation quality; calibrate valuation uncertainty from train OOF errors.
**Spec:** User approved the four-step regularization plan in chat. Preserve current artifacts as baseline. Keep split seed42 and five identical train folds. Never choose parameters from holdout results.
**Architecture:** Reuse training/preprocessing/export and saved RF/LR pipelines. Search 32 stronger-regularized XGBoost configurations, then conditionally promote. Add empirical global 90% OOF log-residual range alongside unchanged user business margin.

## Promotion gate (declared before running search)
- CV log RMSE improves by at least0.001 over incumbent.
- At least4 of5 validation folds improve their log RMSE.
- Mean validation-minus-train RMSE gap shrinks by at least0.01.
- Overall validation Euro MAE no more than1% worse; each price-band MAE no more than5% worse (bands <=1M,1–5M,5–20M,>20M).
- If no candidate qualifies, keep incumbent weights and report that outcome. Smaller gap alone is not success.

## Tasks
- [x]1. Add failing tests for promotion gate, quantile calibration and finite interval arithmetic.
- [x]2. Implement regularization CLI and shared export; run fixed-fold32-trial CV search (max_depth3–5, min_child_weight20–50, stronger alpha/lambda), preserve complete search report, evaluate holdout only after promotion decision.
- [x]3. Rebuild selected XGB train/OOF models only; reuse unchanged RF/LR. Calibrate90% empirical log-error range from train OOF only; export metadata/checksums together with fold models and CSV. Full training also exports calibration.
- [x]4. Expose intervals and whether actual price falls outside range in API, inspector, simulator and model metadata. Business±10% status remains a separate rule; label empirical coverage and limitations explicitly.
- [x]5. Update docs/notebook; run regression/integrity tests, build/lint/browser checks. Independent review and fix pass. Restart local API and verify frontend proxy.

## Constraints and review focus
- Read engineered features from raw tables; exported CSV has fold imputations and must not feed refitting.
- CV tuning/OOF calibration are not nested CV and do not guarantee individual90% coverage.
- Protect old artifacts and current user changes; rollback any failed publication. No commit/push/merge requested.
- Calibration rank ceil((n+1)*coverage) bounded to n; reject empty/mismatched/nonfinite samples.
- Avoid silently resetting uncertainty metadata on future full training. Do not access holdout while choosing candidate.

## Train-CV-only refinement
If the32 shallow screening configurations fail the original gate, test24 focused configurations at depth5/6 with stronger child/alpha/lambda constraints and learning rate0.02/0.03. Preserve screening CV-only records in the final report. Do not relax promotion thresholds or inspect candidate holdout results to choose parameters. Depth6 retains incumbent capacity; regularization is strengthened instead of forcing underfitting.
