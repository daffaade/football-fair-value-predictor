# Scouting Dashboard

React + TypeScript, TanStack Router/Query, Vite dan Tailwind.

```powershell
npm ci
npm run dev
npm run build
npm run lint
npm run test:e2e
```

Scout Radar menyediakan filter, pencarian toleran aksen/typo dan saran dengan keyboard. Inspector menampilkan model scoring dan SHAP yang sesuai. Simulator memakai model utama. Model Lab membaca metrik dan batas interpretasi dari backend.

Default API `/api` diproxy ke localhost:8000 saat development. Pada deployment, set `VITE_API_BASE_URL` sebelum build atau pasang reverse proxy. Gunakan fallback index.html untuk route aplikasi. Backend harus mengizinkan origin frontend melalui CORS_ORIGINS.

Browser tests memakai Edge dan port 5179/8011; konfigurasi: playwright.config.ts. Artefak test diabaikan Git.

Inspector dan simulator menampilkan rentang empiris OOF serta batas interpretasinya. Radar memberi penanda di dalam/luar rentang; Model Lab membandingkan CV/gap baseline dan kandidat. Label valuasi±10% tetap aturan bisnis, bukan probabilitas.
