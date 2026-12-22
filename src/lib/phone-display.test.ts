import { describe, expect, it } from "vitest";
import { formatPhone, phoneMatches } from "./phone-display";

describe("phone display and search", () => {
  it("adds + to international numbers only", () => {
    expect(formatPhone("919876543210")).toBe("+919876543210");
    expect(formatPhone("+919876543210")).toBe("+919876543210");
    expect(formatPhone("9876543210")).toBe("9876543210");
  });
  it("matches with or without +", () => {
    expect(phoneMatches("919876543210", "+91 98765")).toBe(true);
    expect(phoneMatches("+919876543210", "9198765")).toBe(true);
    expect(phoneMatches("919876543210", "ravi 9")).toBe(false);
  });
});
