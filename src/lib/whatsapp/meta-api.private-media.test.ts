import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageTemplate } from "@/types";

const ACCOUNT = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({ signed: [] as string[] }));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number) => {
          h.signed.push(`${bucket}/${path}`);
          return {
            data: { signedUrl: `https://abc.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=t&ttl=${ttl}` },
            error: null,
          };
        },
      }),
    },
  }),
}));

import { sendMediaMessage, sendTemplateMessage } from "./meta-api";
import { __resetSignedMediaCache } from "@/lib/storage/media-access";

let body: Record<string, unknown> | null = null;

beforeEach(() => {
  body = null;
  h.signed = [];
  __resetSignedMediaCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      body = JSON.parse(init?.body as string);
      return { ok: true, json: async () => ({ messages: [{ id: "wamid.T" }] }) } as Response;
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const BASE = { phoneNumberId: "pn", accessToken: "tok", to: "15551230000", accountId: ACCOUNT };

const TEMPLATE = {
  name: "promo",
  header_type: "image",
  header_media_url: `/api/media/chat-media/account-${ACCOUNT}/1-header.jpg`,
  body_text: "Hi",
} as unknown as MessageTemplate;

function headerLink(): string | undefined {
  const components = (body?.template as {
    components: { type: string; parameters: { image: { link: string } }[] }[];
  }).components;
  return components.find((c) => c.type === "header")?.parameters[0].image.link;
}

describe("Meta sends of private bucket media", () => {
  it("sends a signed URL instead of the media route URL", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "image",
      link: `/api/media/chat-media/account-${ACCOUNT}/1-a.jpg`,
    });
    expect(h.signed).toEqual([`chat-media/account-${ACCOUNT}/1-a.jpg`]);
    expect((body?.image as { link: string }).link).toMatch(
      /^https:\/\/abc\.supabase\.co\/storage\/v1\/object\/sign\/chat-media\/.*ttl=86400$/,
    );
  });

  it("refuses to sign another account's media", async () => {
    await expect(
      sendMediaMessage({ ...BASE, kind: "image", link: `/api/media/chat-media/account-${OTHER}/1-a.jpg` }),
    ).rejects.toThrow(/another account/);
    expect(h.signed).toEqual([]);
    expect(body).toBeNull();
  });

  it("signs a template's stored media header", async () => {
    await sendTemplateMessage({ ...BASE, templateName: "promo", template: TEMPLATE });
    expect(headerLink()).toContain("/object/sign/chat-media/");
  });

  it("signs a legacy public URL passed as a header override", async () => {
    await sendTemplateMessage({
      ...BASE,
      templateName: "promo",
      template: TEMPLATE,
      messageParams: {
        headerMediaUrl: `https://abc.supabase.co/storage/v1/object/public/flow-media/account-${ACCOUNT}/2-b.jpg`,
      },
    });
    expect(h.signed).toEqual([`flow-media/account-${ACCOUNT}/2-b.jpg`]);
    expect(headerLink()).toContain("/object/sign/flow-media/");
  });

  it("leaves external header links alone", async () => {
    await sendTemplateMessage({
      ...BASE,
      templateName: "promo",
      template: TEMPLATE,
      messageParams: { headerMediaUrl: "https://cdn.example.com/x.jpg" },
    });
    expect(h.signed).toEqual([]);
    expect(headerLink()).toBe("https://cdn.example.com/x.jpg");
  });
});
