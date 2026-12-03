import { describe, expect, it } from "vitest";
import { followScroll, lastUserMessageId, tidyDraft } from "./assistant-chat";

describe("tidyDraft", () => {
  it("hides the asterisks of a bold not closed yet", () => {
    expect(tidyDraft("6. **Of")).toBe("6. Of");
    expect(tidyDraft("**Ok** e **mai")).toBe("**Ok** e mai");
  });

  it("keeps complete text as it is", () => {
    expect(tidyDraft("**Ok** pronto")).toBe("**Ok** pronto");
    expect(tidyDraft("sem negrito")).toBe("sem negrito");
  });
});

describe("followScroll", () => {
  const history = [
    { id: "u1", role: "user" },
    { id: "a1", role: "assistant" },
    { id: "u2", role: "user" },
  ];

  it("scrolls once for a newly sent request, even when reading above", () => {
    expect(followScroll(false, lastUserMessageId(history), "u1")).toBe(true);
  });

  it("leaves whoever scrolled up alone while the answer arrives", () => {
    // Same request already seen: each chunk of the answer only follows at the bottom.
    expect(followScroll(false, "u2", "u2")).toBe(false);
    expect(followScroll(true, "u2", "u2")).toBe(true);
  });

  it("finds the last request", () => {
    expect(lastUserMessageId(history)).toBe("u2");
    expect(lastUserMessageId([{ id: "a", role: "assistant" }])).toBeUndefined();
  });
});
