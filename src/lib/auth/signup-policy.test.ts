import { describe, expect, it } from "vitest";

import { isSignupEnabled, resolveSignupMode } from "./signup-policy";

describe("isSignupEnabled", () => {
  it("keeps sign-ups open when the variable is unset", () => {
    expect(isSignupEnabled(undefined)).toBe(true);
  });

  it.each(["false", "FALSE", " 0 ", "no", "Off"])(
    "closes sign-ups for %j",
    (value) => {
      expect(isSignupEnabled(value)).toBe(false);
    },
  );

  it.each(["true", "1", "yes", "", "anything"])(
    "keeps sign-ups open for %j",
    (value) => {
      expect(isSignupEnabled(value)).toBe(true);
    },
  );
});

describe("resolveSignupMode", () => {
  it("is open whenever sign-ups are enabled", () => {
    expect(resolveSignupMode(true, false)).toBe("open");
    expect(resolveSignupMode(true, true)).toBe("open");
  });

  it("admits a redeemable invite while sign-ups are closed", () => {
    expect(resolveSignupMode(false, true)).toBe("invite");
  });

  it("is closed without a redeemable invite", () => {
    expect(resolveSignupMode(false, false)).toBe("closed");
  });
});
