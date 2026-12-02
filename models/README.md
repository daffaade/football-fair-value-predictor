# Artefak model

- best_model.joblib: pipeline pemenang CV, dilatih hanya pada partisi train.
- all_models.joblib: tiga pipeline yang dilatih pada train untuk evaluasi holdout dan simulator.
- preprocessor.joblib: preprocessor model utama, termasuk median dan batas persentil train.
- scouting_models.joblib: bundle holdout dan lima bundle OOF. Tiap bundle memuat tiga model; dipakai untuk radar, detail, perbandingan dan SHAP yang konsisten.
- model_metadata.joblib: fitur, metrik, parameter, metode seleksi, keanggotaan fitting, checksum CSV dan batas interpretasi.
- training_report.json: ringkasan hasil training aktual yang dapat dibaca tanpa joblib.

Jalankan training dari backend sesuai README root. CSV processed dan seluruh artefak merupakan satu paket. Hanya muat joblib dari sumber tepercaya. Custom transformer di backend.preprocessing harus tersedia di environment Python.

Model memprediksi log1p valuasi; gunakan expm1(clip(prediction, 0, 20)) untuk Euro. Untuk pemain dataset gunakan service.predict_player agar model fold dan penjelasan sesuai. Untuk input manual gunakan service.predict.

Metadata juga memuat uncertainty_calibration dan regularization_summary. regularization_search.json berisi pencarian aktif untuk generasi saat ini, atau active=false setelah full training baru. Checksum pada laporan harus sama dengan metadata.
