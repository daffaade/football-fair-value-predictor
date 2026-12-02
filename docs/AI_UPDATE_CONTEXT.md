# AI & Team Update Context — Scouting Pipeline Audit, OOF Scoring & Uncertainty Calibration

> **Tujuan Dokumen:** Ringkasan konteks lengkap untuk anggota tim dan AI agent lain setelah pembaruan besar pada branch `fix/scouting-pipeline-audit` (di atas `main` commit `66a335d`). Baca file ini bersama `PROJECT_CONTEXT.md` dan `README.md` sebelum mengubah kode, model, atau laporan.

---

## 1. Ringkasan Eksekutif Perubahan

Seluruh 10 temuan audit + 1 tahap eksperimen regularisasi & kalibrasi ketidakpastian telah diimplementasikan dan diverifikasi penuh:

| # | Area Perbaikan | Status | Lokasi Utama |
| :-: | :--- | :---: | :--- |
| 1 | **Temporal Cutoff Karier:** Semua statistik pertandingan (karier & recent form) dibatasi `date <= latest_valuation_date` (`14.014` baris pasca-valuasi dibuang). Target, klub, dan liga diambil dari baris valuasi yang sama. | Selesai | `backend/src/backend/training.py` |
| 2 | **Train-Only Preprocessing:** Imputasi median & capping persentil ke-99 (`*_per_90`) dipindah ke custom transformer `NumericCleaner` di dalam sklearn `Pipeline` (dipelajari ulang per fold CV). | Selesai | `backend/src/backend/preprocessing.py` |
| 3 | **Validasi Harga Aktual > €0:** `actual_market_value_eur` wajib `>= 0.01` atau `null` (menolak `0`, `NaN`, `Inf`, dan angka `> 1e9`), mencegah status keliru *"Fairly Valued"* untuk input `€0`. | Selesai | `backend/src/backend/schemas.py` |
| 4 | **Pemilihan Model via Train CV:** Model terbaik dipilih murni dari **5-fold train CV RMSE (log)**; holdout test tidak lagi menentukan pemenang. | Selesai | `backend/src/backend/training.py` |
| 5 | **Out-of-Fold (OOF) Radar Scoring:** Scout Radar & Player Inspector memakai 5 bundle `train_oof_0..4` untuk pemain train dan `holdout_test` untuk pemain uji (`models/scouting_models.joblib`), dengan label `prediction_source` di API & UI. | Selesai | `backend/src/backend/services/predictor.py`, `frontend/src/lib/leagues.ts` |
| 6 | **Fixture Test Foto:** Test foto menguji dua kondisi (tersedia & kosong/fallback inisial) tanpa mewajibkan file mentah `dataset/players.csv`. | Selesai | `backend/tests/test_api.py` |
| 7 | **Strict Category Validation:** `position`, `foot`, dan `league_group` dikunci dengan `Literal[...]` di Pydantic sehingga kategori asing ditolak HTTP 422. | Selesai | `backend/src/backend/schemas.py` |
| 8 | **Dokumentasi Mandiri:** Root `README.md` baru + update `backend/`, `frontend/`, `dataset/`, `models/`, `notebooks/README.md` (setup, training ulang, test, deployment). | Selesai | `README.md` |
| 9 | **Pencarian Fleksibel & Autocomplete:** Pencarian normalisasi aksen/diakritik + fallback typo (`SequenceMatcher >= 0.78`), endpoint `/players/suggestions`, dan komponen `PlayerSearch`. | Selesai | `backend/src/backend/services/search.py`, `frontend/src/components/PlayerSearch.tsx` |
| 10 | **Label Nama Liga Human-Readable:** Kode liga (`GB1`, `ES1`, dll.) ditampilkan sebagai nama liga yang jelas di UI, sementara API & model tetap memakai kode asli. | Selesai | `frontend/src/lib/leagues.ts` |
| 11 | **Eksperimen Regularisasi & Kalibrasi Uncertainty 90%:** 56 konfigurasi XGBoost diuji via 5-fold CV dengan promotion gate ketat; interval empiris 90% dari residual OOF train diekspos di API & UI. | Selesai | `backend/src/backend/regularize.py`, `backend/src/backend/uncertainty.py`, `frontend/src/components/UncertaintySummary.tsx` |

---

## 2. Dataset & Metrik Model Terbaru (`models/training_report.json`)

- **Komposisi Dataset Bersih (`dataset/processed/players_clean.csv`):**
  - Total: **`10.157` pemain** (sebelumnya `10.281` sebelum `14.014` penampilan pasca-valuasi dibuang).
  - Split acak 80:20 (`random_state=42`): **`8.125` train** / **`2.032` holdout test**.
  - Fitur: **23 fitur** (`20` numerik + `3` kategorikal).
- **Perbandingan Metrik Holdout (2.032 pemain uji) vs Versi `main` Lama (2.057 uji):**

| Model | CV RMSE (log) | Train $R^2$ (log) | Test $R^2$ (log) | Test $R^2$ (EUR) | Test RMSE (EUR) | Test MAE (EUR) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Linear Regression** | 0,7890 | 0,7482 | 0,7575 | 0,7350 *(lama: 0,6624)* | €5.213.281 *(lama: €6,15M)* | €2.073.426 *(lama: €2,25M)* |
| **Random Forest** | 0,6928 | 0,9133 | 0,8079 | 0,7840 *(lama: 0,7772)* | €4.706.690 *(lama: €5,00M)* | €1.806.288 *(lama: €1,91M)* |
| **XGBoost (Terbaik)** | **0,6289** | **0,9230** | **0,8413** | **0,8537** *(lama: 0,8463)* | **€3.874.473** *(lama: €4,15M)* | **€1.576.590** *(lama: €1,72M)* |

- **Hyperparameter XGBoost Incumbent:**
  `max_depth=6`, `min_child_weight=20`, `n_estimators=600`, `learning_rate=0.03`, `subsample=0.8`, `colsample_bytree=0.7`, `reg_alpha=0.5`, `reg_lambda=1.0`.

---

## 3. Hasil Eksperimen Regularisasi & Kalibrasi Uncertainty

### A. Regularisasi XGBoost (`models/regularization_search.json`)
- **Promotion Gate (ditetapkan sebelum eksperimen, hanya memakai 5-fold train CV):**
  1. CV log RMSE turun minimal `0,001`.
  2. Minimal `4/5` fold validasi membaik.
  3. Rata-rata gap `val_rmse_log - train_rmse_log` menyusut minimal `0,01`.
  4. Overall validation EUR MAE tidak memburuk `> 1%`, dan tiap price band (`<=€1M`, `€1–5M`, `€5–20M`, `>€20M`) tidak memburuk `> 5%`.
- **Hasil:**
  - Fase 1 (*screening*, 32 kandidat, `max_depth` 3–5): `0/32` lolos.
  - Fase 2 (*focused*, 24 kandidat, `max_depth` 5–6): `0/24` lolos (kandidat terbaik menurunkan CV log RMSE ke `0,6274` di `4/5` fold, tetapi gap melebar dari `0,2115` → `0,2365`).
  - **Total: `0/56` kandidat lolos (`promoted = false`).** Bobot XGBoost incumbent tetap dipertahankan. **Jangan mengklaim overfitting berhasil dihilangkan.**

### B. Kalibrasi Rentang Ketidakpastian 90% (`backend/src/backend/uncertainty.py`)
- Dikalibrasi murni dari residual absolut log **train-OOF** (`n = 8.125`, `q_log = 1,0137`, rank `ceil((n+1) * 0.9)`).
- **Holdout empirical coverage:** **`89,47%`** (tidak dipakai untuk memilih parameter).
- **Pemisahan Aturan Bisnis vs Model:** Margin `±10%` (*Undervalued / Fairly Valued / Overvalued*) tetap menjadi aturan klasifikasi bisnis terpisah; `prediction_interval` dan `outside_prediction_interval` memberi konteks batas ketidakpastian model di API & UI (`UncertaintySummary`).

---

## 4. Perubahan Kontrak API & Frontend Penting

- **Endpoint Baru:** `GET /players/suggestions?q=...` untuk autocomplete pemain (normalisasi aksen + typo ringan).
- **Field Baru pada API Response:**
  - `PredictResponse`: `prediction_interval` (`lower_eur`, `upper_eur`, `coverage`, `n_calibration`, `method`) dan `prediction_source`.
  - `ValuationResult` & `PlayerRecord`: `outside_prediction_interval` (`bool | None`), `prediction_source`, `valuation_date`.
- **Integritas Artefak:** `FairValueService.load()` memverifikasi checksum SHA-256 `players_clean.csv` terhadap `model_metadata.joblib`. Selalu ganti folder `models/` dan `dataset/processed/players_clean.csv` sebagai satu paket atomik.
- **Ukuran Artefak:** `models/scouting_models.joblib` berukuran ~67,8 MB (di bawah batas keras GitHub 100 MB, namun akan memunculkan peringatan >50 MB saat `git push`).

---

## 5. Bukti Verifikasi Terakhir

- `backend`: `pytest` → **60 passed** (`test_api.py`, `test_artifacts.py`, `test_regularization.py`, `test_search.py`, `test_training.py`).
- `frontend`: `npm run lint` (`0` errors/warnings), `npm run build` lulus, `npm run test:e2e` (Playwright) → **2 passed**.
- `notebooks/fair_value_pipeline.ipynb`: Dieksekusi bersih dengan kernel `football-fair-value` (mode default tanpa `RETRAIN_MODELS=1`).

---

## 6. Guardrails & Keterbatasan untuk AI Agent / Pengembang Berikutnya

1. **Jangan melonggarkan promotion gate atau memilih hyperparameter dari holdout.** Holdout test sudah diamati pada diagnosis sebelumnya, sehingga bukan validasi eksternal baru.
2. **Non-nested CV:** Tuning hyperparameter & kalibrasi OOF memakai partisi train yang sama; interval 90% bersifat empiris marginal global, bukan jaminan cakupan individual per pemain atau kelompok harga (terutama pemain `>€20M` yang masih cenderung *under-predicted*).
3. **Atribut Snapshot:** Identitas klub & liga berasal dari baris valuasi bertanggal, tetapi statistik klub, sisa kontrak, dan caps internasional masih berupa *snapshot* saat ini.
4. **Sinkronisasi Laporan/PPT:** Jika branch ini di-merge ke `main`, perbarui angka dataset (`10.157` pemain, `2.032` uji) dan tabel metrik evaluasi pada Laporan Akhir dan slide PPT agar konsisten dengan `models/training_report.json`.
