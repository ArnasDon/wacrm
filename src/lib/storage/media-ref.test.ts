import { describe, expect, it } from "vitest";
import {
  isSendableMediaUrl,
  mediaProxyUrl,
  parseMediaObject,
  parseMediaUrl,
} from "./media-ref";

function stable(url: string | null): string | null {
  const ref = parseMediaUrl(url);
  return ref ? mediaProxyUrl(ref.bucket, ref.path) : url;
}

const ACCOUNT = "11111111-2222-3333-4444-555555555555";
const USER = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("parseMediaObject", () => {
  it("resolves a chat-media object to its account", () => {
    expect(parseMediaObject("chat-media", [`account-${ACCOUNT}`, "inbound", "1-a.jpg"])).toEqual({
      bucket: "chat-media",
      path: `account-${ACCOUNT}/inbound/1-a.jpg`,
      owner: { kind: "account", id: ACCOUNT },
    });
  });

  it("resolves an avatar to the user that owns it", () => {
    expect(parseMediaObject("avatars", [USER, "avatar-1.png"])?.owner).toEqual({
      kind: "user",
      id: USER,
    });
  });

  it("accepts both folder shapes in flow-media", () => {
    expect(parseMediaObject("flow-media", [`account-${ACCOUNT}`, "f.mp4"])?.owner.kind).toBe("account");
    expect(parseMediaObject("flow-media", [USER, "f.mp4"])?.owner.kind).toBe("user");
  });

  it("refuses folder shapes a bucket never uses", () => {
    expect(parseMediaObject("chat-media", [USER, "a.png"])).toBeNull();
    expect(parseMediaObject("avatars", [`account-${ACCOUNT}`, "a.png"])).toBeNull();
    expect(parseMediaObject("chat-media", ["account-not-a-uuid", "a.png"])).toBeNull();
  });

  it("refuses unknown buckets and bare folders", () => {
    expect(parseMediaObject("secrets", [`account-${ACCOUNT}`, "a.png"])).toBeNull();
    expect(parseMediaObject("chat-media", [`account-${ACCOUNT}`])).toBeNull();
  });

  it.each([
    [[`account-${ACCOUNT}`, "..", "x.png"]],
    [[`account-${ACCOUNT}`, "%2e%2e", "x.png"]],
    [[`account-${ACCOUNT}`, "a%2f..%2f..%2fx.png"]],
    [[`account-${ACCOUNT}`, "a%5cb.png"]],
    [[`account-${ACCOUNT}`, "", "x.png"]],
    [[`account-${ACCOUNT}`, "."]],
    [[`account-${ACCOUNT}`, "x%00.png"]],
    [[`account-${ACCOUNT}`, "%E0%A4%A"]],
  ])("refuses traversal and malformed segments %j", (segments) => {
    expect(parseMediaObject("chat-media", segments)).toBeNull();
  });
});

describe("parseMediaUrl", () => {
  it("parses the media route form", () => {
    expect(parseMediaUrl(`/api/media/chat-media/account-${ACCOUNT}/1-a%20b.pdf?x=1`)?.path).toBe(
      `account-${ACCOUNT}/1-a b.pdf`,
    );
  });

  it("parses a legacy public bucket URL from any host", () => {
    expect(
      parseMediaUrl(
        `https://abc.supabase.co/storage/v1/object/public/avatars/${USER}/avatar-1.png`,
      ),
    ).toMatchObject({ bucket: "avatars", path: `${USER}/avatar-1.png` });
  });

  it("ignores external URLs, the WhatsApp proxy and other buckets", () => {
    expect(parseMediaUrl("https://cdn.example.com/a.png")).toBeNull();
    expect(parseMediaUrl("/api/whatsapp/media/123")).toBeNull();
    expect(
      parseMediaUrl(`https://abc.supabase.co/storage/v1/object/public/other/account-${ACCOUNT}/a.png`),
    ).toBeNull();
    expect(parseMediaUrl(`/api/media/chat-media/account-${ACCOUNT}/../../x`)).toBeNull();
    expect(parseMediaUrl(null)).toBeNull();
  });
});

describe("legacy URL rewriting", () => {
  it("rewrites a legacy public URL to the media route, like migration 069", () => {
    expect(
      stable(
        `https://abc.supabase.co/storage/v1/object/public/chat-media/account-${ACCOUNT}/1-a%20b.pdf?download=1`,
      ),
    ).toBe(`/api/media/chat-media/account-${ACCOUNT}/1-a%20b.pdf`);
  });

  it("leaves everything else alone", () => {
    expect(stable("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(stable(null)).toBeNull();
  });

  it("round-trips through mediaProxyUrl", () => {
    const url = mediaProxyUrl("flow-media", `account-${ACCOUNT}/1-file name.png`);
    expect(url).toBe(`/api/media/flow-media/account-${ACCOUNT}/1-file%20name.png`);
    expect(stable(url)).toBe(url);
  });
});

describe("isSendableMediaUrl", () => {
  it("accepts http(s) and media route URLs only", () => {
    expect(isSendableMediaUrl("https://cdn.example.com/a.png")).toBe(true);
    expect(isSendableMediaUrl(`/api/media/chat-media/account-${ACCOUNT}/a.png`)).toBe(true);
    expect(isSendableMediaUrl("/api/media/chat-media/nope/a.png")).toBe(false);
    expect(isSendableMediaUrl("ftp://x/a.png")).toBe(false);
  });
});
