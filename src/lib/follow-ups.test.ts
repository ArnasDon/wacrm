import { describe, expect, it } from "vitest";
import { addDays } from "./follow-ups";

describe("addDays", () => {
  it("crosses month and year ends", () => {
    expect(addDays("2026-12-22", 30)).toBe("2027-01-21");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
});
