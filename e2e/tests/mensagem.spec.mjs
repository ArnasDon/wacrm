// AG LABS: a customer message posted to the Evolution webhook, as the
// Evolution server would, lands in Conversas once (a resend is ignored).
// The test contact is deleted at the end.
import { test, expect } from "@playwright/test";
import { remote } from "../lib/remote.mjs";

// DDD 00 does not exist, so this can never be a real customer.
const PHONE = "5500000000001";
const NAME = "Teste E2E";

test.describe("mensagem recebida", () => {
  const run = Date.now().toString(36).toUpperCase();
  const msgId = `E2E${run}`;
  const text = `Mensagem de teste ${run}`;
  const vars = {
    E2E_ACCOUNT_ID: process.env.E2E_ACCOUNT_ID,
    E2E_PHONE: PHONE,
    E2E_NAME: NAME,
    E2E_MSG_ID: msgId,
    E2E_TEXT: text,
  };

  test.afterAll(({}, info) => {
    if (info.project.name === "computador") remote("cleanup", vars);
  });

  test("chega em Conversas uma vez só", async ({ page }) => {
    test.skip(test.info().project.name !== "computador", "uma vez basta");
    expect(remote("inbound", vars)).toBe("200");
    expect(remote("inbound", vars), "reenvio do mesmo id").toBe("200");
    await expect.poll(() => Number(remote("count", vars))).toBe(1);

    await page.goto("/inbox");
    await page.getByText(NAME).first().click();
    // One bubble in the thread (the list preview is a <p>).
    await expect(page.locator("span", { hasText: text })).toHaveCount(1);
  });
});
