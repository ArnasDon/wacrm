// AG LABS: every main screen opens without a crash, a server error or a
// sideways scroll, in both interface modes, on desktop and phone.
import { test, expect } from "@playwright/test";

const COMMON = [
  "/inbox",
  "/contacts",
  "/pipelines",
  "/broadcasts",
  "/settings?tab=whatsapp",
  "/settings?tab=profile",
];
const ROUTES = {
  assistente: ["/inicio", "/agente", "/assistente", "/automacoes", ...COMMON],
  avancado: ["/dashboard", "/agents", "/automations", "/flows", "/notifications", ...COMMON],
};

for (const [mode, routes] of Object.entries(ROUTES)) {
  test.describe(`modo ${mode}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((m) => localStorage.setItem("aglabs-ui-mode", m), mode);
    });

    for (const route of routes) {
      test(route, async ({ page }) => {
        const crashes = [];
        page.on("pageerror", (err) => crashes.push(err.message));

        const res = await page.goto(route);
        expect(res?.status() ?? 0, "HTTP status").toBeLessThan(500);
        await page.waitForLoadState("load");
        await page.waitForTimeout(1500); // client data and realtime settle

        expect(new URL(page.url()).pathname, "still signed in").not.toMatch(/^\/login/);
        await expect(page.getByText(/Application error|Internal Server Error/)).toHaveCount(0);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, "sideways scroll (px)").toBeLessThanOrEqual(1);
        expect(crashes, "uncaught errors").toEqual([]);
      });
    }
  });
}
