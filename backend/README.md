# Backend FastAPI

Dari folder ini:
```powershell
uv sync --locked --group training
uv run backend
uv run python -m pytest tests -q
```

Training CPU lengkap: `uv run --group training python -m backend.training --raw-dir ../dataset/archive --jobs 2`.

Endpoint: `GET /health`, `/metadata`, `/players`, `/players/suggestions?search=mbappe`, `/players/{id}`, `/players/{id}/image`, `/players/{id}/predict`, dan `POST /predict`. Dokumentasi input lengkap: `/docs`.

Input kategorikal divalidasi; angka harus finite dan maksimal 1 miliar. Harga aktual yang diisi minimal EUR 0,01. Foto opsional. Kode liga tetap merupakan input model; frontend mengubahnya menjadi nama tampilan.

Detail reproduksibilitas, konfigurasi dan batas interpretasi ada di README root. Transformasi yang diserialisasi berada di `backend.preprocessing`; notebook dan CLI memakai implementasi yang sama.

Regularisasi terkontrol: `uv run --group training python -m backend.regularize --trials 32 --jobs 2`. PredictionResponse memuat prediction_interval (rentang empiris OOF), valuation.outside_prediction_interval menyatakan perbandingan aktual terhadap rentang, dan /metadata menyajikan metode serta hasil eksperimen. Model lama tanpa kalibrasi mengembalikan null, bukan interval buatan.
