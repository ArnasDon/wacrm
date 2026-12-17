// Days are the business's (America/Lima, UTC-5), whatever clock runs the
// tests. Every instant here is written in UTC so that it shows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOW_SHORT_MON_FIRST,
  daysAgoStart,
  lastNDayKeys,
  localDayKey,
  mondayIndex,
  startOfLocalDay,
  startOfLocalMonth,
} from "./date-utils";

const at = (iso: string) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
};
afterEach(() => {
  vi.useRealTimers();
});

describe("startOfLocalDay", () => {
  it("is midnight in Lima, also when UTC is already on the next day", () => {
    expect(startOfLocalDay(new Date("2026-05-18T13:45:22.500Z")).toISOString()).toBe("2026-05-18T05:00:00.000Z");
    expect(startOfLocalDay(new Date("2026-05-19T01:30:00Z")).toISOString()).toBe("2026-05-18T05:00:00.000Z");
  });

  it("does not mutate the input", () => {
    const d = new Date("2026-05-18T13:45:22.500Z");
    startOfLocalDay(d);
    expect(d.toISOString()).toBe("2026-05-18T13:45:22.500Z");
  });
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

it("a month starts at its first midnight in Lima", () => {
  expect(startOfLocalMonth(new Date("2026-06-01T03:00:00Z")).toISOString()).toBe("2026-05-01T05:00:00.000Z");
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

describe("lastNDayKeys", () => {
  beforeEach(() => at("2026-05-19T02:00:00Z"));

  it("returns n consecutive chronological keys ending today", () => {
    expect(lastNDayKeys(3)).toEqual(["2026-05-16", "2026-05-17", "2026-05-18"]);
    expect(lastNDayKeys(1)).toEqual(["2026-05-18"]);
  });

  it("rolls back across a month boundary", () => {
    at("2026-05-02T13:00:00Z");
    expect(lastNDayKeys(4)).toEqual(["2026-04-29", "2026-04-30", "2026-05-01", "2026-05-02"]);
  });
});

describe("mondayIndex", () => {
  const may = (day: number) => new Date(Date.UTC(2026, 4, day, 12));

  it("maps Monday → 0 and Sunday → 6", () => {
    expect([18, 19, 23, 24].map((day) => mondayIndex(may(day)))).toEqual([0, 1, 5, 6]);
  });

  it("Monday at 20:00 in Lima is still Monday", () => {
    expect(mondayIndex(new Date("2026-05-19T01:00:00Z"))).toBe(0);
  });

  it("aligns with DOW_SHORT_MON_FIRST labels", () => {
    expect(DOW_SHORT_MON_FIRST[mondayIndex(may(18))]).toBe("Mon");
    expect(DOW_SHORT_MON_FIRST[mondayIndex(may(24))]).toBe("Sun");
  });
});
