import { defineConfig } from '@playwright/test'
import path from 'node:path'

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5179', channel: 'msedge', headless: true, trace: 'retain-on-failure' },
  webServer: [
    { command: `"${path.resolve('../backend/.venv/Scripts/python.exe')}" -m uvicorn backend.main:app --host 127.0.0.1 --port 8011`,
      env: { CORS_ORIGINS: 'http://127.0.0.1:5179' }, url: 'http://127.0.0.1:8011/health', timeout: 120_000, reuseExistingServer: false },
    { command: 'npm run dev -- --host 127.0.0.1 --port 5179 --strictPort',
      env: { VITE_API_BASE_URL: 'http://127.0.0.1:8011' }, url: 'http://127.0.0.1:5179', reuseExistingServer: false },
  ],
})
