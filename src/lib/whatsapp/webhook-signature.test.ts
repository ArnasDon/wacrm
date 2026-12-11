import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  parseAppSecrets,
  verifyAccountWebhookSignature,
  verifyMetaWebhookSignature,
  verifyTokenMatches,
  type WebhookAccountSecret,
  type WebhookCandidateIds,
} from "./webhook-signature";

const SECRET = process.env.META_APP_SECRET!;

function signedHeader(body: string, secret: string = SECRET): string {
  const hex = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return `sha256=${hex}`;
}

describe("verifyMetaWebhookSignature", () => {
  it("accepts a request signed with the correct secret", () => {
    const body = JSON.stringify({ object: "whatsapp_business_account" });
    expect(verifyMetaWebhookSignature(body, signedHeader(body))).toBe(true);
  });

  it("rejects a signature computed with a different secret", () => {
    const body = "{}";
    expect(verifyMetaWebhookSignature(body, signedHeader(body, "wrong"))).toBe(
      false,
    );
  });

  it("rejects when the body has been tampered with after signing", () => {
    const original = '{"entry":[]}';
    const header = signedHeader(original);
    const tampered = '{"entry":[{"id":"injected"}]}';
    expect(verifyMetaWebhookSignature(tampered, header)).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(verifyMetaWebhookSignature("anything", null)).toBe(false);
  });

  it("rejects a header without the sha256= prefix", () => {
    const body = "{}";
    const hex = crypto
      .createHmac("sha256", SECRET)
      .update(body)
      .digest("hex");
    expect(verifyMetaWebhookSignature(body, hex)).toBe(false);
    expect(verifyMetaWebhookSignature(body, `sha512=${hex}`)).toBe(false);
  });

  it("rejects a header of the wrong length without throwing", () => {
    // timingSafeEqual would throw on length mismatch — the guard inside
    // the verifier should catch this and return false instead.
    expect(verifyMetaWebhookSignature("{}", "sha256=tooshort")).toBe(false);
  });

  describe("several comma-separated secrets (issue #500)", () => {
    const originalSecret = process.env.META_APP_SECRET;
    const SECOND = "second-app-secret";
    const THIRD = "third-app-secret";
    beforeEach(() => {
      // Deliberately messy: stray spaces and an empty slot, which an
      // operator editing a hosting panel's env field will produce.
      process.env.META_APP_SECRET = ` ${SECRET} , ${SECOND},,${THIRD} `;
    });
    afterEach(() => {
      process.env.META_APP_SECRET = originalSecret;
    });

    it("accepts a request signed by any configured app", () => {
      const body = '{"entry":[{"id":"waba-under-app-2"}]}';
      expect(verifyMetaWebhookSignature(body, signedHeader(body, SECRET))).toBe(true);
      expect(verifyMetaWebhookSignature(body, signedHeader(body, SECOND))).toBe(true);
      expect(verifyMetaWebhookSignature(body, signedHeader(body, THIRD))).toBe(true);
    });

    it("still rejects a signature from an app that is not configured", () => {
      const body = "{}";
      expect(
        verifyMetaWebhookSignature(body, signedHeader(body, "some-fourth-app")),
      ).toBe(false);
    });

    it("does not treat the empty slot between commas as a valid secret", () => {
      const body = "{}";
      expect(verifyMetaWebhookSignature(body, signedHeader(body, ""))).toBe(false);
    });

    it("rejects tampering regardless of which app signed", () => {
      const header = signedHeader('{"a":1}', SECOND);
      expect(verifyMetaWebhookSignature('{"a":2}', header)).toBe(false);
    });
  });

  describe("parseAppSecrets", () => {
    it("splits on commas, trims, and drops empties", () => {
      expect(parseAppSecrets(" a , b,,c ,")).toEqual(["a", "b", "c"]);
    });

    it("returns a single secret unchanged", () => {
      expect(parseAppSecrets("only-one")).toEqual(["only-one"]);
    });

    it("returns nothing for unset, empty, or comma-only values", () => {
      expect(parseAppSecrets(undefined)).toEqual([]);
      expect(parseAppSecrets("")).toEqual([]);
      expect(parseAppSecrets(" , ,")).toEqual([]);
    });
  });

  describe("fail-closed when secret is missing", () => {
    const originalSecret = process.env.META_APP_SECRET;
    beforeEach(() => {
      delete process.env.META_APP_SECRET;
    });
    afterEach(() => {
      process.env.META_APP_SECRET = originalSecret;
    });

    it("rejects even a correctly-formed signature when no secret is configured", () => {
      const body = "{}";
      // Use the original secret to produce the header so we can verify
      // the rejection is solely due to missing config.
      const header = signedHeader(body, originalSecret!);
      expect(verifyMetaWebhookSignature(body, header)).toBe(false);
    });

    it("treats a value of only commas and spaces as not configured", () => {
      process.env.META_APP_SECRET = " , ";
      const body = "{}";
      expect(verifyMetaWebhookSignature(body, signedHeader(body, " , "))).toBe(false);
      expect(verifyMetaWebhookSignature(body, signedHeader(body, ""))).toBe(false);
    });
  });
});

describe("verifyTokenMatches", () => {
  it("accepts an identical token", () => {
    expect(verifyTokenMatches("my-verify-token", "my-verify-token")).toBe(true);
  });

  it("rejects a token that differs in content or length", () => {
    expect(verifyTokenMatches("my-verify-token", "my-verify-tokem")).toBe(false);
    expect(verifyTokenMatches("my-verify-token", "my-verify-token-2")).toBe(false);
    expect(verifyTokenMatches("my-verify-token", "my-verify")).toBe(false);
    expect(verifyTokenMatches("my-verify-token", "")).toBe(false);
  });

  it("does not treat NUL padding as equal", () => {
    expect(verifyTokenMatches("abc", "\0abc")).toBe(false);
    expect(verifyTokenMatches("abc", "abc\0")).toBe(false);
  });
});

describe("verifyAccountWebhookSignature", () => {
  const DEPLOYMENT_SECRET = "deployment-secret";
  const OWN_SECRET_A = "account-a-own-secret";
  const OWN_SECRET_C = "account-c-own-secret";

  const accountA: WebhookAccountSecret = {
    accountId: "acct-a",
    phoneNumberId: "111",
    wabaId: "900",
    appSecret: { kind: "own", secret: OWN_SECRET_A },
  };
  const accountB: WebhookAccountSecret = {
    accountId: "acct-b",
    phoneNumberId: "222",
    wabaId: "901",
    appSecret: { kind: "fallback" },
  };
  const accountC: WebhookAccountSecret = {
    accountId: "acct-c",
    phoneNumberId: "333",
    wabaId: "902",
    appSecret: { kind: "own", secret: OWN_SECRET_C },
  };
  const brokenAccount: WebhookAccountSecret = {
    accountId: "acct-broken",
    phoneNumberId: "444",
    wabaId: "903",
    appSecret: { kind: "unusable" },
  };
  const knownAccounts = [accountA, accountB, accountC, brokenAccount];

  function messageEntry(wabaId: string, phoneNumberId: string) {
    return {
      id: wabaId,
      changes: [
        { field: "messages", value: { metadata: { phone_number_id: phoneNumberId }, messages: [] } },
      ],
    };
  }

  function templateEntry(wabaId: string) {
    return { id: wabaId, changes: [{ field: "message_template_status_update", value: { event: "APPROVED" } }] };
  }

  function bodyWith(...entries: unknown[]): string {
    return JSON.stringify({ object: "whatsapp_business_account", entry: entries });
  }

  function makeResolver(accounts: WebhookAccountSecret[] = knownAccounts) {
    const calls: WebhookCandidateIds[] = [];
    const resolve = async (ids: WebhookCandidateIds) => {
      calls.push(ids);
      return accounts.filter(
        (account) =>
          (account.phoneNumberId !== null && ids.phoneNumberIds.includes(account.phoneNumberId)) ||
          (account.wabaId !== null && ids.wabaIds.includes(account.wabaId)),
      );
    };
    return { resolve, calls };
  }

  async function verify(rawBody: string, secret: string | null, accounts?: WebhookAccountSecret[]) {
    const resolver = makeResolver(accounts);
    const result = await verifyAccountWebhookSignature({
      rawBody,
      signatureHeader: secret === null ? null : signedHeader(rawBody, secret),
      resolveSecrets: resolver.resolve,
      fallbackSecrets: [DEPLOYMENT_SECRET],
    });
    return { result, calls: resolver.calls };
  }

  it("accepts a delivery signed with the account's own app secret", async () => {
    const { result } = await verify(bodyWith(messageEntry("900", "111")), OWN_SECRET_A);
    expect(result).toMatchObject({ ok: true, accountIds: ["acct-a"], droppedEntries: 0 });
    expect(result.ok && result.payload.entry).toHaveLength(1);
  });

  it("rejects a delivery for an account with its own secret that was signed with the deployment secret", async () => {
    const { result } = await verify(bodyWith(messageEntry("900", "111")), DEPLOYMENT_SECRET);
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("falls back to the deployment secret for an account without its own", async () => {
    const { result } = await verify(bodyWith(messageEntry("901", "222")), DEPLOYMENT_SECRET);
    expect(result).toMatchObject({ ok: true, accountIds: ["acct-b"] });
  });

  it("rejects a delivery for a fallback account signed with another account's secret", async () => {
    const { result } = await verify(bodyWith(messageEntry("901", "222")), OWN_SECRET_A);
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("rejects a delivery signed with an unknown secret", async () => {
    const { result } = await verify(bodyWith(messageEntry("900", "111")), "attacker-secret");
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("rejects a body changed after signing", async () => {
    const signed = bodyWith(messageEntry("900", "111"));
    const tampered = bodyWith(messageEntry("900", "111"), messageEntry("901", "222"));
    const result = await verifyAccountWebhookSignature({
      rawBody: tampered,
      signatureHeader: signedHeader(signed, OWN_SECRET_A),
      resolveSecrets: makeResolver().resolve,
      fallbackSecrets: [DEPLOYMENT_SECRET],
    });
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("fails closed for an account whose stored secret cannot be decrypted", async () => {
    const { result } = await verify(bodyWith(messageEntry("903", "444")), DEPLOYMENT_SECRET);
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("finds the account by WABA id when an entry carries no phone number", async () => {
    const { result } = await verify(bodyWith(templateEntry("902")), OWN_SECRET_C);
    expect(result).toMatchObject({ ok: true, accountIds: ["acct-c"] });
    const { result: fallbackSigned } = await verify(bodyWith(templateEntry("902")), DEPLOYMENT_SECRET);
    expect(fallbackSigned).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("keeps only the entries whose account trusts the matching secret in a mixed batch", async () => {
    const body = bodyWith(messageEntry("900", "111"), messageEntry("901", "222"), messageEntry("902", "333"));
    const { result } = await verify(body, OWN_SECRET_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.accountIds).toEqual(["acct-a"]);
    expect(result.droppedEntries).toBe(2);
    expect(result.payload.entry).toEqual([messageEntry("900", "111")]);
  });

  it("keeps every fallback account's entries when the deployment secret signed a mixed batch", async () => {
    const body = bodyWith(messageEntry("900", "111"), messageEntry("901", "222"), messageEntry("999", "555"));
    const { result } = await verify(body, DEPLOYMENT_SECRET);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.accountIds).toEqual(["acct-b"]);
    expect(result.payload.entry).toEqual([messageEntry("901", "222"), messageEntry("999", "555")]);
  });

  it("drops an entry that mixes numbers of accounts with different secrets", async () => {
    const mixed = {
      id: "900",
      changes: [
        { field: "messages", value: { metadata: { phone_number_id: "111" } } },
        { field: "messages", value: { metadata: { phone_number_id: "333" } } },
      ],
    };
    const { result } = await verify(bodyWith(mixed), OWN_SECRET_A);
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("looks up every phone number and WABA id in the batch once", async () => {
    const body = bodyWith(messageEntry("900", "111"), messageEntry("900", "111"), templateEntry("902"));
    const { calls } = await verify(body, OWN_SECRET_A);
    expect(calls).toEqual([{ phoneNumberIds: ["111"], wabaIds: ["900", "902"] }]);
  });

  it("rejects a missing or malformed signature header before any lookup", async () => {
    const body = bodyWith(messageEntry("900", "111"));
    const resolver = makeResolver();
    for (const header of [null, "", "sha1=abc"]) {
      const result = await verifyAccountWebhookSignature({
        rawBody: body,
        signatureHeader: header,
        resolveSecrets: resolver.resolve,
        fallbackSecrets: [DEPLOYMENT_SECRET],
      });
      expect(result).toEqual({ ok: false, reason: "missing_signature" });
    }
    expect(resolver.calls).toHaveLength(0);
  });

  it.each([
    ["not JSON", "{oops"],
    ["a JSON array", "[]"],
    ["no entry list", JSON.stringify({ object: "whatsapp_business_account" })],
    ["a non-object entry", JSON.stringify({ entry: ["x"] })],
  ])("rejects a body that is %s without a lookup", async (_label, rawBody) => {
    const { result, calls } = await verify(rawBody, DEPLOYMENT_SECRET);
    expect(result).toEqual({ ok: false, reason: "malformed_body" });
    expect(calls).toHaveLength(0);
  });

  it("rejects everything when no secret is configured anywhere", async () => {
    const body = bodyWith(messageEntry("999", "555"));
    const result = await verifyAccountWebhookSignature({
      rawBody: body,
      signatureHeader: signedHeader(body, DEPLOYMENT_SECRET),
      resolveSecrets: makeResolver([]).resolve,
      fallbackSecrets: [],
    });
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });
});
