import { describe, expect, it } from "vitest";

import { initials } from "./initials";

describe("initials", () => {
  it.each([
    ["Koky Olivas", "K"],
    ["élida", "É"],
    ["luisalfredo", "L"],
    ["Lic. T.M. Diego", "L"],
    // A letter of the name says more than the emoji before it.
    ["🌸 Ana", "A"],
    ["(Ana)", "A"],
    // Decorated letters take two codes: half of one is the broken symbol.
    ["𝓨𝓸𝓼𝓮𝓵𝓲𝓷", "Y"],
    // Names made of emoji, alone, joined and with a skin tone.
    ["🪷", "🪷"],
    ["💞🐾🐾🐾🐣.", "💞"],
    ["👩‍⚕️", "👩‍⚕️"],
    ["👍🏽 ok", "O"],
    ["🇵🇪", "🇵🇪"],
    // Nothing to show.
    [".", "#"],
    ["+51 900 000 000", "#"],
    ["   ", "#"],
    [null, "#"],
    [undefined, "#"],
  ])("%s → %s", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });

  it("takes one letter per word up to the limit", () => {
    expect(initials("Koky Olivas Pérez", 2)).toBe("KO");
    expect(initials("Koky 🌸", 2)).toBe("K");
    expect(initials("🪷🐣", 2)).toBe("🪷");
  });
});
