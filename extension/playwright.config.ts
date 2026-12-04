import { defineConfig } from "@playwright/test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { E2E } from "./tests/e2e/env";

/**
 * End-to-end tests of the built extension (dist-test) against:
 *   - a throwaway CredFlow backend on 127.0.0.1:8011 with an empty temporary SQLite database (synthetic data only)
 *   - the mock portal on localhost:5179
 * Nothing here touches backend/credflow.db, backend/storage or the keys in backend/.env.
 */
// A fresh folder per run. Playwright loads this file again in the test worker: reuse the folder there.
if (!process.env.CREDFLOW_E2E_TMP) {
  process.env.CREDFLOW_E2E_TMP = mkdtempSync(join(tmpdir(), "credflow-e2e-"));
  mkdirSync(join(process.env.CREDFLOW_E2E_TMP, "storage"), { recursive: true });
}
const TMP = process.env.CREDFLOW_E2E_TMP;

const backend = resolve(import.meta.dirname, "../backend");
const python = process.platform === "win32" ? join(backend, ".venv", "Scripts", "python.exe") : join(backend, ".venv", "bin", "python");


export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: { trace: "retain-on-failure" },
  webServer: [
    {
      command: `"${python}" -m uvicorn app.main:app --host 127.0.0.1 --port 8011`,
      cwd: backend,
      url: `${E2E.api}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ENVIRONMENT: "development",
        DATABASE_URL: `sqlite:///${join(TMP, "e2e.db").split("\\").join("/")}`,
        STORAGE_DIR: join(TMP, "storage"),
        SECRET_KEY: "e2e-secret-key-only-for-throwaway-tests-0123456789",
        ENCRYPTION_KEY: "8i_dEmZ8wq_8sQyJ3cr5v8Y9pM6W-0j2zG7l9Xq4T1U=",
        ANTHROPIC_API_KEY: "",
        SMTP_PASSWORD: "",
        SMTP_HOST: "",
        ADMIN_EMAIL: E2E.adminEmail,
        ADMIN_PASSWORD: E2E.startPassword,
        SEED_SAMPLE_DATA: "false",
        CREDFLOW_NO_JOBS: "1",
        RUN_JOBS: "false",
      },
    },
    {
      command: "npx vite --config mock-portal/vite.config.ts",
      url: `${E2E.portal}/index.html`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
