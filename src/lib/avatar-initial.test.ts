import { describe, expect, it } from "vitest";
import { avatarInitial, avatarInitials } from "./avatar-initial";

describe("avatarInitial", () => {
  it("skips a leading emoji and takes the first letter", () => {
    expect(avatarInitial("🎼🎶 ana")).toBe("A");
    expect(avatarInitial("ícaro")).toBe("Í");
  });

  it("shows an emoji-only name's first symbol whole, never half of it", () => {
    expect(avatarInitial("🎼🎶")).toBe("🎼");
    expect(avatarInitial("👨‍👩‍👧")).toBe("👨‍👩‍👧");
  });

  it("falls back when empty", () => {
    expect(avatarInitial("  ")).toBe("?");
    expect(avatarInitial(null, "U")).toBe("U");
  });
});

describe("avatarInitials", () => {
  it("uses the first and last words with letters", () => {
    expect(avatarInitials("Maria 🌸 da Silva")).toBe("MS");
    expect(avatarInitials("🎼🎶")).toBe("🎼");
    expect(avatarInitials("+55 64 9999")).toBe("5");
  });
});
