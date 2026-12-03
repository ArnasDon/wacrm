import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("APP_FORMAT_LOCALE", () => {
  it("writes money the Brazilian way in the Portuguese build", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_LOCALE", "pt");
    const { formatCurrency } = await import("@/lib/currency");
    expect(formatCurrency(2500, "BRL").replace(/\s/g, " ")).toBe("R$ 2.500");
  });

  it("keeps the runtime default when the build has no locale", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_LOCALE", "");
    const { APP_FORMAT_LOCALE } = await import("./format-locale");
    expect(APP_FORMAT_LOCALE).toBeUndefined();
  });
});
