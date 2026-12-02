# Notebook Data Mining

fair_value_pipeline.ipynb memuat audit mentah, distribusi target, korelasi, hasil CV/holdout, feature importance, radar dan pemeriksaan SHAP. Implementasi cleaning/training diimpor dari backend.training agar notebook dan API tidak memiliki aturan terpisah.

Pasang environment dengan `uv sync --locked --group training` dari backend. Perintah menjalankan notebook dan opsi RETRAIN_MODELS tersedia di README root. Default tidak mengulangi tuning jika artefak sudah tersedia.

Pipeline memakai 23 fitur; data train/test dibagi 80/20 dengan seed 42. Model dipilih berdasarkan 5-fold train CV RMSE log, kemudian dilaporkan metrik holdout log/Euro. Statistik klub/kontrak/caps dan pemilihan parameter OOF mempunyai batas interpretasi yang dijelaskan di notebook dan training_report.json.
