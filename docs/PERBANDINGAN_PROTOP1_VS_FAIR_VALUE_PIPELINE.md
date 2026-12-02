# Perbandingan Notebook: `protop1.ipynb` vs `notebooks/fair_value_pipeline.ipynb`

Dokumen ini merangkum seluruh perbedaan antara notebook versi lama/mandiri (`d:\Download D\protop1.ipynb`) dan notebook versi terbaru hasil audit pipeline (`notebooks/fair_value_pipeline.ipynb`) di repositori proyek.

---

## 1. Ringkasan Eksekutif & Perbandingan Umum

Secara arsitektur, `protop1.ipynb` adalah notebook **standalone** (*all-in-one*) yang menuliskan seluruh logika pemrosesan data, tuning model, evaluasi, dan ekspor `.joblib` langsung di dalam cell notebook. Sebaliknya, `notebooks/fair_value_pipeline.ipynb` sudah **terintegrasi penuh dengan modul backend** (`backend.training`, `backend.preprocessing`, `backend.services.predictor`) agar eksperimen di notebook dan inferensi di aplikasi web menggunakan kode yang persis sama (*single source of truth*).

| Aspek | `protop1.ipynb` (Versi Lama) | `notebooks/fair_value_pipeline.ipynb` (Versi Baru) |
| :--- | :--- | :--- |
| **Jumlah Cell & Ukuran File** | `26` cell (`1.368.684` bytes / ~1,37 MB) | `13` cell (`320.465` bytes / ~320 KB) |
| **Arsitektur Kode** | *Standalone* — seluruh fungsi & hyperparameter ditulis ulang di notebook. | Modular — mengimpor langsung `backend.training` dan `FairValueService` dari `backend/src/`. |
| **Sumber Data Mentah** | Hardcoded `Path("../dataset")` (harus dijalankan dari folder `notebooks/`). | Otomatis mencari `REPO_ROOT` (`PROJECT_CONTEXT.md`), default `dataset/archive` atau env `RAW_DATA_DIR`. |
| **Perilaku Eksekusi Default** | Selalu melatih ulang seluruh model (Linear Regression, 20 iter RF, 25 iter XGB) dan menimpa file di `../models/`. | **Read-only by default:** membaca artefak terlatih di `models/`. Pelatihan ulang hanya jalan jika `RETRAIN_MODELS=1`. |

---

## 2. Perbedaan Pengolahan Data, Temporal Cutoff & Anti-Leakage

Perubahan paling krusial secara metodologi ada pada cara mencegah kebocoran data (*data leakage*) baik dari waktu pertandingan maupun dari statistik pra-pemrosesan:

1. **Temporal Cutoff Karier (`date <= latest_valuation_date`):**
   - **`protop1.ipynb`:** Hanya membatasi jendela *recent form* (`0 <= days_before_val <= 365`), sedangkan statistik karier (*all-time* `total_matches`, `total_minutes`, `goals`, `assists`, kartu, `cl_appearances`, `el_appearances`) diagregasi dari **seluruh** baris `appearances.csv` tanpa batas tanggal valuasi.
   - **`fair_value_pipeline.ipynb`:** Membatasi seluruh statistik karier maupun *recent form* agar hanya menghitung laga **sebelum atau tepat pada tanggal valuasi terbaru** (`post_valuation_appearances_excluded = 14.014` baris penampilan pasca-valuasi dibuang). Target, klub, dan liga juga diselaraskan pada baris valuasi bertanggal yang sama.
2. **Jumlah Data Bersih & Pembagian Train/Test (`80:20`, `random_state=42`):**
   - **`protop1.ipynb`:** **`10.281` pemain** (`8.224` train / `2.057` test).
   - **`fair_value_pipeline.ipynb`:** **`10.157` pemain** (`8.125` train / `2.032` holdout test) karena penyaringan temporal cutoff mengurangi 124 pemain yang tidak lagi memenuhi ambang batas menit bermain.
3. **Lokasi Imputasi & *Winsorizing* (Train-Only vs Full-Dataset):**
   - **`protop1.ipynb`:** Imputasi median (`contract_months_left`, `height_in_cm` per posisi, serta atribut klub) dan *winsorizing* persentil ke-99 pada 6 rasio `*_per_90` dijalankan di dalam `clean_and_engineer_features()` **sebelum `train_test_split`**, sehingga statistik median/kuantil data test ikut terbaca.
   - **`fair_value_pipeline.ipynb`:** Membiarkan nilai hilang tetap ada setelah `clean_and_engineer_features()` (terlihat pada Cell 3: `height_in_cm` = `73` missing, `contract_months_left` = `1.597` missing), lalu memindahkan imputasi median & *winsorizing* persentil ke-99 ke transformer `NumericCleaner` **di dalam `sklearn.pipeline.Pipeline`**, sehingga dihitung ulang secara terpisah di tiap *fold* CV dan hanya pada data latih.

---

## 3. Perbedaan EDA & Visualisasi

`protop1.ipynb` menyimpan lebih banyak grafik diagnostik eksploratif dan evaluasi visual langsung di dalam notebook, sedangkan `fair_value_pipeline.ipynb` lebih ringkas karena fokus pada audit metodologi:

| Visualisasi / Audit | `protop1.ipynb` | `fair_value_pipeline.ipynb` |
| :--- | :--- | :--- |
| **Audit Missing Values & Duplikat** | Ada (Cell 5: `df_raw` sebelum filter, 0 duplikat). | Ada (Cell 3: pasca-filter pada `FEATURE_COLS`, 0 duplikat). |
| **Tabel Outlier IQR & 6 Boxplot** | **Ada** (Cell 6: tabel IQR 10 fitur + 6 boxplot). | **Tidak ada.** |
| **Distribusi Target (`raw` vs `np.log1p`)** | Ada + print mean, median, skewness (`11,75` → `0,70`), kurtosis (`217,55` → `0,69`) (Cell 7). | Ada plot histogram 2 panel tanpa ringkasan statistik teks skewness/kurtosis (Cell 3). |
| **Uji Korelasi Pearson & Spearman** | Dihitung pada `df_raw` (sebelum cleaning) terhadap `raw_eur` & `log_eur` + barh ranking + heatmap Top 10 (Cell 8). | Dihitung pada `df_engineered` (pasca-filter `10.157` pemain) terhadap `log_market_value` + ditandai eksplisit sebagai **analisis deskriptif** (Cell 4). |
| **Cek Multikolinearitas (`\|r\| > 0.85`) & Heatmap Fitur** | Ada pengecekan eksplisit `high_corr_pairs` + heatmap beranotasi angka (Cell 12). | Ada heatmap korelasi `NUMERIC_FEATURES` tanpa anotasi angka dan tanpa loop pengecekan `0.85` (Cell 4). |
| **Bar Chart Komparasi Metrik** | Ada (3 panel: `RMSE_EUR`, `R2_EUR`, `MAE_EUR` dalam Juta EUR dengan label nilai, Cell 17). | Ada (3 panel sederhana: `R2_EUR`, `RMSE_EUR`, `MAE_EUR`, Cell 6). |
| **Scatter Plot *Actual vs Predicted*** | **Ada** (3 panel dengan garis ideal $y = x$, Cell 18). | **Tidak ada.** |
| **Distribusi *Residual Error* (KDE)** | **Ada** (skala log & skala Juta EUR, Cell 19). | **Tidak ada.** |
| **Top 15 Feature Importance** | Ada (Cell 22, nama fitur dibersihkan dari prefiks `num__`/`cat__`). | Ada (Cell 10, masih menampilkan prefiks `num__`/`cat__`). |

---

## 4. Perbedaan Kriteria Pemilihan Model & Hasil Metrik

### A. Kriteria Pemilihan Model Terbaik
- **`protop1.ipynb`:** Memilih model terbaik berdasarkan skor **`R2_EUR` pada data holdout test** (`eval_df.sort_values("R2_EUR", ascending=False)`).
- **`fair_value_pipeline.ipynb`:** Memilih model terbaik murni berdasarkan **`5-fold train CV RMSE (log)`** (`Linear Regression: 0,7890`, `Random Forest: 0,6928`, `XGBoost: 0,6289`). Data holdout tidak pernah dipakai untuk memilih pemenang maupun hyperparameter.

### B. Perbandingan Metrik Evaluasi (Holdout Test)

| Model | Metrik | `protop1.ipynb` (`2.057` uji) | `fair_value_pipeline.ipynb` (`2.032` uji) | Perubahan |
| :--- | :--- | :---: | :---: | :--- |
| **Linear Regression** | `Train_R2_Log` / `Test_R2_Log` | `0,7549` / `0,7616` | `0,7482` / `0,7575` | `-0,0067` / `-0,0041` |
| | `RMSE_Log` / `MAE_Log` | `0,7744` / `0,5974` | `0,7727` / `0,5946` | Membaik tipis |
| | `R2_EUR` | `0,6624` | **`0,7350`** | **`+0,0726`** |
| | `RMSE_EUR` / `MAE_EUR` | `€6.151.056` / `€2.254.611` | **`€5.213.281` / `€2.073.426`** | Error turun signifikan |
| **Random Forest** | `Train_R2_Log` / `Test_R2_Log` | `0,9221` / `0,8110` | `0,9133` / `0,8079` | `-0,0088` / `-0,0031` |
| | `RMSE_Log` / `MAE_Log` | `0,6895` / `0,5230` | `0,6876` / `0,5280` | Relatif stabil |
| | `R2_EUR` | `0,7772` | **`0,7840`** | **`+0,0068`** |
| | `RMSE_EUR` / `MAE_EUR` | `€4.997.324` / `€1.905.589` | **`€4.706.690` / `€1.806.288`** | Error turun |
| **XGBoost (Terbaik)** | `Train_R2_Log` / `Test_R2_Log` | `0,9255` / `0,8399` | `0,9230` / **`0,8413`** | Overfit gap `0,0856` → **`0,0818`** |
| | `RMSE_Log` / `MAE_Log` | `0,6345` / `0,4787` | **`0,6251` / `0,4745`** | Membaik |
| | `R2_EUR` | `0,8463` | **`0,8537`** | **`+0,0074`** |
| | `RMSE_EUR` / `MAE_EUR` | `€4.149.951` / `€1.716.886` | **`€3.874.473` / `€1.576.590`** | Error turun ~€275K / ~€140K |

---

## 5. Fitur Baru yang Hanya Ada di `fair_value_pipeline.ipynb`

1. **Audit Regularisasi XGBoost & Kalibrasi Uncertainty 90% (Cell 7–8):**
   - Menguji **56 kandidat** hyperparameter XGBoost pada 5-fold train CV (`Promoted: False`, `0/56` lolos *promotion gate*), sehingga bobot incumbent tetap dipertahankan.
   - Menghitung rentang ketidakpastian empiris **90%** dari residual absolut log **train-OOF** (`n = 8.125`, `q_log = 1,0137`), dengan *holdout empirical coverage* sebesar **`89,47%`**.
2. **Skoring Radar Out-of-Fold (OOF) & Klasifikasi 3 Status (Cell 9–10):**
   - **`protop1.ipynb`** hanya mengevaluasi *Undervalued* pada `2.057` data test dengan pembagian biner (`Predicted > Actual`: **`1.067` Undervalued** vs **`990` Overvalued**).
   - **`fair_value_pipeline.ipynb`** mengevaluasi seluruh `10.157` pemain di `players_clean.csv` memakai `scouting_value_eur` (dari 5 bundle `train_oof_0..4` untuk pemain latih dan `holdout_test` untuk pemain uji) serta pita toleransi **±10%**: **`4.505` Undervalued**, **`4.184` Overvalued**, dan **`1.468` Fairly Valued**.
3. **Verifikasi SHAP Lokal Terintegrasi `FairValueService` (Cell 11):**
   - `protop1.ipynb` belum menguji **SHAP** di notebook (hanya menampilkan `feature_importances_` global).
   - `fair_value_pipeline.ipynb` memanggil langsung `FairValueService.predict_player()` untuk pemain termahal (`Erling Haaland`, sumber `train_oof_4`), memverifikasi sifat aditif SHAP (`base_value_log + sum(shap_value) ≈ predicted_log_value` dengan toleransi `< 0.001`), menampilkan 12 kontributor SHAP teratas, serta menampilkan rentang harga empiris (`€54,01M` – `€410,14M`, `outside_prediction_interval = False`).
4. **Bagian Batas Interpretasi & Reproduksibilitas (Cell 12):**
   - Menambahkan catatan eksplisit bahwa atribut klub, sisa kontrak, dan caps internasional masih bersifat *snapshot* terkini, SHAP berada pada skala log, dan skema CV bersifat *non-nested*.

---

## 6. Perbedaan Output & Artefak Model

- **`protop1.ipynb` (Cell 13 & 24):** Menyimpan langsung `dataset/processed/players_clean.csv` (`10.281 x 29`) serta 4 file artefak di `models/`: `best_model.joblib`, `preprocessor.joblib`, `all_models.joblib`, dan `model_metadata.joblib`.
- **`fair_value_pipeline.ipynb`:** Dalam mode default, hanya membaca artefak yang dihasilkan `backend.training` (yang juga menghasilkan `models/scouting_models.joblib` dan `models/training_report.json` beserta checksum dataset SHA-256).

---

## 7. Kesimpulan Penggunaan

- Gunakan **`notebooks/fair_value_pipeline.ipynb`** sebagai **acuan utama** untuk angka laporan akhir, integrasi dashboard, dan metodologi terbaru (bebas kebocoran temporal, preprocessing per-fold, seleksi model berbasis CV, OOF scouting, SHAP, serta kalibrasi interval 90%).
- **`protop1.ipynb`** cukup disimpan sebagai arsip versi awal atau rujukan kode apabila ingin mengambil kembali grafik diagnostik tambahan seperti *boxplot* outlier IQR, *scatter plot Actual vs Predicted*, dan kurva KDE *residual error* yang tidak dicantumkan di versi ringkasnya.
