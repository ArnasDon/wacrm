import { describe, expect, it } from "vitest";

import {
  TURNSTILE_SCRIPT_SRC,
  captchaOptions,
  isCaptchaSatisfied,
  turnstileSiteKey,
} from "./turnstile";

describe("turnstileSiteKey", () => {
  it("is null when the key is unset or blank", () => {
    expect(turnstileSiteKey(undefined)).toBeNull();
    expect(turnstileSiteKey("   ")).toBeNull();
  });

  it("returns the trimmed key", () => {
    expect(turnstileSiteKey(" 0x4AAA ")).toBe("0x4AAA");
  });
});

describe("isCaptchaSatisfied", () => {
  it("never blocks a form when Turnstile is off", () => {
    expect(isCaptchaSatisfied(null, null)).toBe(true);
  });

  it("blocks the form until a token arrives when Turnstile is on", () => {
    expect(isCaptchaSatisfied("0x4AAA", null)).toBe(false);
    expect(isCaptchaSatisfied("0x4AAA", "token")).toBe(true);
  });
});

describe("captchaOptions", () => {
  it("adds nothing without a token so Supabase calls stay unchanged", () => {
    expect(captchaOptions(null)).toEqual({});
  });

  it("passes the token as captchaToken", () => {
    expect(captchaOptions("token")).toEqual({ captchaToken: "token" });
  });
});

it("loads the Turnstile script from Cloudflare's fixed host", () => {
  expect(new URL(TURNSTILE_SCRIPT_SRC).host).toBe("challenges.cloudflare.com");
});
