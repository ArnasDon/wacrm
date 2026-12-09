import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetSignedMediaCache,
  accountOwnsMedia,
  MediaAccessError,
  META_MEDIA_URL_TTL_SECONDS,
  resolveMetaMediaLink,
  type MediaAccessDeps,
} from "./media-access";

const ACCOUNT = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const TEAMMATE = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const STRANGER = "ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee";

function deps(now = 1_000_000): MediaAccessDeps & {
  signObject: ReturnType<typeof vi.fn>;
} {
  return {
    accountIdForUser: async (userId) =>
      userId === TEAMMATE ? ACCOUNT : userId === STRANGER ? OTHER : null,
    signObject: vi.fn(async (bucket: string, path: string, ttl: number) =>
      `https://abc.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=t&ttl=${ttl}`,
    ),
    now: () => now,
  };
}

beforeEach(() => __resetSignedMediaCache());

describe("accountOwnsMedia", () => {
  it("matches account folders against the caller's account", async () => {
    expect(await accountOwnsMedia({ kind: "account", id: ACCOUNT }, ACCOUNT, deps())).toBe(true);
    expect(await accountOwnsMedia({ kind: "account", id: OTHER }, ACCOUNT, deps())).toBe(false);
  });

  it("matches user folders through the owner's account", async () => {
    expect(await accountOwnsMedia({ kind: "user", id: TEAMMATE }, ACCOUNT, deps())).toBe(true);
    expect(await accountOwnsMedia({ kind: "user", id: STRANGER }, ACCOUNT, deps())).toBe(false);
    expect(
      await accountOwnsMedia({ kind: "user", id: "00000000-0000-0000-0000-000000000000" }, ACCOUNT, deps()),
    ).toBe(false);
  });
});

describe("resolveMetaMediaLink", () => {
  it("passes external URLs through untouched", async () => {
    const d = deps();
    expect(await resolveMetaMediaLink("https://cdn.example.com/a.png", ACCOUNT, d)).toBe(
      "https://cdn.example.com/a.png",
    );
    expect(d.signObject).not.toHaveBeenCalled();
  });

  it("signs the account's own media for long enough for Meta to fetch it", async () => {
    const d = deps();
    const link = await resolveMetaMediaLink(
      `/api/media/chat-media/account-${ACCOUNT}/1-a.png`,
      ACCOUNT,
      d,
    );
    expect(d.signObject).toHaveBeenCalledWith(
      "chat-media",
      `account-${ACCOUNT}/1-a.png`,
      META_MEDIA_URL_TTL_SECONDS,
    );
    expect(META_MEDIA_URL_TTL_SECONDS).toBeGreaterThanOrEqual(60 * 60);
    expect(link).toContain("/object/sign/chat-media/");
  });

  it("signs legacy public URLs too", async () => {
    const d = deps();
    await resolveMetaMediaLink(
      `https://abc.supabase.co/storage/v1/object/public/flow-media/${TEAMMATE}/f.mp4`,
      ACCOUNT,
      d,
    );
    expect(d.signObject).toHaveBeenCalledWith("flow-media", `${TEAMMATE}/f.mp4`, META_MEDIA_URL_TTL_SECONDS);
  });

  it("refuses another account's media without signing it", async () => {
    const d = deps();
    await expect(
      resolveMetaMediaLink(`/api/media/chat-media/account-${OTHER}/1-a.png`, ACCOUNT, d),
    ).rejects.toBeInstanceOf(MediaAccessError);
    await expect(
      resolveMetaMediaLink(`/api/media/avatars/${STRANGER}/avatar.png`, ACCOUNT, d),
    ).rejects.toBeInstanceOf(MediaAccessError);
    expect(d.signObject).not.toHaveBeenCalled();
  });

  it("does not serve a cached signature to another account", async () => {
    const url = `/api/media/chat-media/account-${ACCOUNT}/1-a.png`;
    await resolveMetaMediaLink(url, ACCOUNT, deps());
    await expect(resolveMetaMediaLink(url, OTHER, deps())).rejects.toBeInstanceOf(MediaAccessError);
  });

  it("reuses a fresh signature and re-signs once half of it has elapsed", async () => {
    const url = `/api/media/chat-media/account-${ACCOUNT}/1-a.png`;
    const first = deps(0);
    await resolveMetaMediaLink(url, ACCOUNT, first);
    await resolveMetaMediaLink(url, ACCOUNT, first);
    expect(first.signObject).toHaveBeenCalledTimes(1);

    const later = deps((META_MEDIA_URL_TTL_SECONDS * 1000) / 2 + 1);
    await resolveMetaMediaLink(url, ACCOUNT, later);
    expect(later.signObject).toHaveBeenCalledTimes(1);
  });

  it("fails loudly when storage cannot sign", async () => {
    const d = deps();
    d.signObject.mockResolvedValueOnce(null);
    await expect(
      resolveMetaMediaLink(`/api/media/chat-media/account-${ACCOUNT}/missing.png`, ACCOUNT, d),
    ).rejects.toBeInstanceOf(MediaAccessError);
  });
});
