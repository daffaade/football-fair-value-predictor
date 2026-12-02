# Scouting Audit Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans. Steps use checkbox tracking.

**Goal:** Complete the ten changes approved in the chat and retrain from dataset/archive.
**Architecture:** Share deterministic engineering and fitted train-only preprocessing between CLI and notebook. Select by train CV, evaluate once on holdout, persist fold pipelines for honest scouting and matching SHAP. Keep existing API/UI architecture.
**Tech Stack:** Python, pandas, sklearn, XGBoost, SHAP, FastAPI, React/TypeScript.
**Spec:** The ten-item plan approved in this chat; PROJECT_CONTEXT.md defines the domain.

## Constraints
- Preserve user CSVs and the pre-existing routeTree.gen.ts edit.
- Use CPU parallelism of 2; seed 42; train/test 80/20; five-fold CV.
- Never use test to select models or fit preprocessing.
- Keep league codes in model/API inputs, show readable labels in all UI surfaces.
- Save old artifacts before replacement; no push, publish, or merge.

## Tasks

Final review addendum: use dated valuation club/league for feature lookup and labels; sanitize validation errors for raw non-finite JSON. Retrain and repeat final verification after this correction.
- [x] 1. Add regression tests for temporal boundaries, train-only preprocessing, zero/category validation, optional photos and flexible search. Run RED.
- [x] 2. Implement backend/training.py and preprocessing.py; CLI trains LR, RF (20 trials), XGB (25 trials), selects by train CV log RMSE, reports holdout Euro/log metrics, builds five train OOF model bundles, stages exports, verifies checksums and rolls back replacements on failure. Run unit tests GREEN then full training.
- [x] 3. Fix API validation, photo tests, shared normalized/fuzzy search, suggestions endpoint; load fold bundles for consistent cached prediction, comparison and SHAP. Run backend tests.
- [x] 4. Add accessible debounced autocomplete with cancelable queries; shared readable league names across radar, inspector, simulator, metadata. Verify typecheck/build/lint and browser keyboard interactions.
- [x] 5. Replace duplicated notebook implementation with imports from the tested training module, retain EDA/plots, execute notebook without retraining. Update all README/context claims and record actual metrics.
- [x] 6. Run full tests, artifact integrity checks and browser smoke tests. Independent final review; fix substantive findings and repeat affected checks.

## Review Focus
- Missing/all-null numeric inputs; unseen categories and non-finite numbers.
- No post-valuation appearances, target/date alignment, no holdout used in selection.
- Every scouting row excludes that player from model training; explanations use same pipeline.
- Accents, special Latin letters, multiword/typo queries, empty/no matches, stale query responses.
- Keyboard suggestions and real league names; fallback with absent raw CSVs.
