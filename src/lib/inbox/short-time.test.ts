import { expect, it } from "vitest";
import { shortTimeAgo } from "./short-time";

const now = Date.parse("2026-10-20T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000);

it.each([
  [0, "0min"], [59, "59min"], [125, "2h"], [60 * 30, "1d"], [60 * 24 * 29, "29d"],
])("shortens %i minutes", (minutes, expected) => {
  expect(shortTimeAgo(ago(minutes), "es", now).replace(/\s/g, "")).toBe(expected);
});

it("moves to months and never shows a negative age for a clock ahead of ours", () => {
  expect(shortTimeAgo(ago(60 * 24 * 65), "en", now)).toBe("2 mths");
  expect(shortTimeAgo(new Date(now + 90_000), "en", now)).toBe("0m");
});
