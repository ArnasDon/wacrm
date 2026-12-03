// AG LABS: end-to-end checks against a deployed Tom CRM (see README.md).
import { defineConfig, devices } from "@playwright/test";

const STATE = new URL("./.auth/state.json", import.meta.url).pathname;
const launchOptions = process.env.CHROMIUM_PATH
  ? { executablePath: process.env.CHROMIUM_PATH }
  : {};

export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  workers: 2,
  reporter: [["list"]],
  globalSetup: "./global-setup.mjs",
  use: {
    baseURL: process.env.E2E_BASE_URL,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    launchOptions,
    storageState: STATE,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "computador", use: { viewport: { width: 1280, height: 800 } } },
    { name: "celular", use: { ...devices["Pixel 7"], launchOptions } },
  ],
});
