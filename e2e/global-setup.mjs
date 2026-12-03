// AG LABS: signs in once with a magic-link token and saves the session for
// every test. E2E_EMAIL must be an admin of E2E_ACCOUNT_ID.
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { remote } from "./lib/remote.mjs";

export const STATE = new URL("./.auth/state.json", import.meta.url).pathname;

export default async function globalSetup(config) {
  for (const name of ["E2E_BASE_URL", "E2E_EMAIL", "E2E_ACCOUNT_ID", "E2E_SSH"]) {
    if (!process.env[name]) throw new Error(`${name} is not set (see e2e/README.md)`);
  }
  const { baseURL, launchOptions } = config.projects[0].use;
  const token = remote("login", { E2E_EMAIL: process.env.E2E_EMAIL });
  const browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({ baseURL });
  await page.goto(`/auth/callback?token_hash=${encodeURIComponent(token)}&type=magiclink&next=/inicio`);
  await page.waitForURL((url) => !url.pathname.startsWith("/auth") && !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  mkdirSync(new URL("./.auth/", import.meta.url).pathname, { recursive: true });
  await page.context().storageState({ path: STATE });
  await browser.close();
}
