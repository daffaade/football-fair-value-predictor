# Football Fair Value Predictor

Proyek Data Mining untuk mengestimasi valuasi Transfermarkt pemain dan membuat shortlist scouting. Model membandingkan Linear Regression, Random Forest dan XGBoost. Prediksi bukan jaminan harga transfer atau keuntungan investasi.

## Menjalankan aplikasi (PowerShell)

Prasyarat: Python 3.13+, uv, Node.js yang kompatibel dengan Vite 8, dan npm.

Terminal backend:
```powershell
cd backend
uv sync --locked --group training
uv run backend
```
API: http://localhost:8000, dokumentasi interaktif: http://localhost:8000/docs.

Terminal frontend:
```powershell
cd frontend
npm ci
npm run dev
```
Buka alamat yang ditampilkan Vite, biasanya http://localhost:5173. Proxy `/api` hanya aktif pada server development.

## Data mentah dan training ulang

Lima CSV dibutuhkan di `dataset/archive/`: `players.csv`, `appearances.csv`, `clubs.csv`, `competitions.csv`, `player_valuations.csv`. Folder mentah diabaikan Git. Untuk lokasi lain gunakan `--raw-dir`.

```powershell
cd backend
uv run --group training python -m backend.training --raw-dir ../dataset/archive --jobs 2
```

Pipeline membatasi semua penampilan sampai tanggal valuasi dan mengambil target dari baris valuasi yang sama. Rekayasa fitur deterministik dilakukan sebelum split; median dan persentil 99 dipelajari hanya dari train di setiap pipeline/CV fold. Seed 42, split train/test 80/20, 5-fold CV pada train, 20 percobaan Random Forest dan 25 percobaan XGBoost. Model terbaik dipilih dari CV RMSE log terkecil; holdout tidak menentukan pemenang.

Radar menggunakan lima bundle model OOF untuk pemain train dan model train utama untuk pemain holdout. Pemain yang dinilai tidak ikut fitting bundle miliknya. Tuning dilakukan pada seluruh partisi train, sehingga OOF ini bukan nested-CV. Detail pemain, perbandingan model dan SHAP memakai bundle yang sama. Simulator memakai model train utama; hasilnya dapat berbeda dari radar pemain yang dipilih.

Ekspor menghasilkan CSV, lima joblib, dan `models/training_report.json`. Output disiapkan serta diperiksa sebelum penggantian berkas; jangan menjalankan training bersamaan dengan server produksi. Simpan cadangan seluruh folder `models/` dan CSV processed sebagai satu paket sebelum training. Backend mengecek checksum CSV terhadap metadata.

## Pengujian
```powershell
cd backend
uv run python -m pytest tests -q
cd ../frontend
npm run build
npm run lint
npm run test:e2e
```
Browser tests menggunakan Microsoft Edge terpasang, menjalankan server sementara pada port 8011 dan 5179. Tutup layanan lain pada kedua port tersebut sebelum test. Konfigurasi ada di `frontend/playwright.config.ts`; ubah channel jika menggunakan browser lain.

Notebook:
```powershell
cd backend
uv run --group training python -m ipykernel install --user --name football-fair-value --display-name "Football Fair Value"
uv run --group training python -m nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=1200 ../notebooks/fair_value_pipeline.ipynb
```
Default notebook mengeksplorasi data mentah dan memeriksa artefak yang sudah dilatih. Untuk training lengkap dari notebook, set `$env:RETRAIN_MODELS="1"` sebelum perintah tersebut; hapus variabel setelahnya dengan `Remove-Item Env:RETRAIN_MODELS`.

## Deployment

Set `VITE_API_BASE_URL` ke URL backend sebelum `npm run build`, atau konfigurasi reverse proxy `/api` pada hosting. Tambahkan origin frontend ke `CORS_ORIGINS` backend (pisahkan koma). Konfigurasi backend lainnya: `MODELS_DIR`, `DATA_PATH`, `RAW_PLAYERS_PATH`. Sajikan semua route frontend menggunakan fallback `index.html`.

## Batas interpretasi

- Statistik klub, kontrak dan caps internasional tidak merekonstruksi keadaan historis pada tanggal valuasi. Pembatasan pertandingan memperbaiki satu sumber leakage, bukan menjamin seluruh fitur historis sempurna.
- Valuasi target berasal dari Transfermarkt; model dapat mempelajari bias sumber tersebut.
- SHAP berada pada skala log dan menjelaskan model, bukan hubungan sebab-akibat.
- Status default memakai toleransi ±10%; harga aktual minimal EUR 0,01 atau kosong untuk melewati perbandingan.
- Pencarian mendukung potongan nama/klub, normalisasi aksen dan typo ringan. Saran tampil setelah dua karakter; nama asli dipertahankan. Nama liga hanya label tampilan, kode dataset tetap digunakan model/API.
- Muat joblib hanya dari sumber tepercaya. Tidak ada autentikasi; konfigurasi saat ini ditujukan untuk demo lokal.

Rencana pengerjaan: `docs/superpowers/plans/2026-12-02-scouting-audit.md`. Hasil training aktual: `models/training_report.json`.

Identitas klub dan liga untuk fitur serta label pemain diambil dari baris valuasi bertanggal. Statistik klub diambil dari snapshot tabel clubs untuk ID klub tersebut; tidak tersedia riwayat statistik klub lengkap.


## Mengurangi overfitting dan rentang empiris

Pertahankan data mentah dan baseline yang sama. Dari backend:
```powershell
uv run --group training python -m backend.regularize --trials 32 --jobs 2
```
Kandidat hanya mengganti XGBoost jika CV log RMSE membaik minimal0,001; minimal4/5 fold membaik; gap RMSE train–validasi turun minimal0,01; MAE Euro keseluruhan tidak memburuk lebih dari1% dan setiap kelompok harga tidak lebih dari5%. Batas kelompok dibandingkan pada target log asli, dan MAE dihitung dari jumlah seluruh galat dibagi populasi kelompok. Holdout dievaluasi setelah keputusan dikunci dan tidak memilih parameter.

Jika screening belum lolos, eksperimen terarah dapat dijalankan dengan `--focused --trials 24`; ini menguji kedalaman5/6 dengan regularisasi lebih kuat, tanpa melonggarkan kriteria. Catatan screening berbasis CV disertakan bila tersedia. RF/LR dan fold terkait dipakai ulang karena dataset/split sama; perubahan data mentah mengharuskan full training terlebih dahulu.

`models/regularization_search.json` menyimpan hasil kandidat dan keputusan. Laporan diikat ke checksum dataset/model. Full training berikutnya menggantinya dengan catatan tidak aktif agar hasil lama tidak disangka hasil generasi baru.

Rentang empiris90% berasal dari kuantil galat absolut log prediksi OOF pada partisi train saja, lalu ditransformasikan ke Euro. UI membedakan harga aktual di dalam/luar rentang. Ini kalibrasi empiris marginal, bukan jaminan cakupan90% pada setiap pemain, kelompok harga atau musim baru. Tuning dan kalibrasi OOF belum nested. Margin bisnis±10% tetap dapat diatur dan tidak menyatakan tingkat kepastian.
