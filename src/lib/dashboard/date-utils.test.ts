// Days are the business's (America/Lima, UTC-5), whatever clock runs the
// tests. Every instant here is written in UTC so that it shows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { daysAgoStart, localDayKey } from "./date-utils";

const at = (iso: string) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
};
afterEach(() => {
  vi.useRealTimers();
});

describe("daysAgoStart", () => {
  beforeEach(() => at("2026-05-19T02:00:00Z")); // 21:00 of the 18th

  it("returns midnight N days before today", () => {
    expect(daysAgoStart(3).toISOString()).toBe("2026-05-15T05:00:00.000Z");
    expect(daysAgoStart(0).toISOString()).toBe("2026-05-18T05:00:00.000Z");
  });

  it("crosses month boundaries cleanly", () => {
    at("2026-05-02T13:00:00Z");
    expect(daysAgoStart(5).toISOString()).toBe("2026-04-27T05:00:00.000Z");
  });
});

describe("localDayKey", () => {
  it("files 20:30 in Lima under that day, not under the next", () => {
    expect(localDayKey(new Date("2026-12-16T01:30:00Z"))).toBe("2026-12-15");
    expect(localDayKey("2026-12-16T05:00:00Z")).toBe("2026-12-16");
  });

  it("zero-pads month and day", () => {
    expect(localDayKey("2026-09-05T12:00:00Z")).toBe("2026-09-05");
  });
});
