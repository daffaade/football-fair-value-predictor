# Dataset

Data mentah: Kaggle Football Data from Transfermarkt (David Cariboo). Simpan CSV di `dataset/archive/` atau tentukan `--raw-dir` pada CLI. Jangan commit CSV mentah.

Lima input: players.csv, appearances.csv, clubs.csv, competitions.csv, player_valuations.csv.

`processed/players_clean.csv` diekspor oleh pipeline bersama model yang cocok. Berisi identitas, 23 fitur, target log/Euro, tanggal valuasi, foto opsional, sumber prediksi dan nilai scouting. Jumlah aktual tersedia pada models/training_report.json; jangan mengandalkan angka dari training lama.

Fitur numerik kosong diisi menggunakan statistik bagian train milik model scoring pemain tersebut. Nilai rasio asli tetap disimpan; clipping persentil dilakukan di dalam pipeline model masing-masing. Jangan mengubah CSV tanpa mengekspor ulang paket model: checksum diperiksa backend.

Nama klub dan liga adalah keadaan yang tercatat pada tanggal valuasi, bukan klub pemain terbaru. Kolom current_club_name dipertahankan untuk kompatibilitas API.
