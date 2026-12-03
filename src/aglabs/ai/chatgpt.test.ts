import { describe, expect, it } from "vitest";
import { AiError } from "@/lib/ai/types";
import { credentialFromTokens, jwtClaims, parseCredential, readCodexStream, serializeCredential } from "./chatgpt";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims: unknown) => `h.${b64(claims)}.s`;
const access = jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acc-1" }, exp: 1 });

function stream(text: string) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      // split mid-event, as the network does
      const bytes = new TextEncoder().encode(text);
      c.enqueue(bytes.slice(0, 17));
      c.enqueue(bytes.slice(17));
      c.close();
    },
  });
}
const event = (o: unknown) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;

describe("chatgpt credential", () => {
  it("reads the ChatGPT account and email from the tokens", () => {
    const c = credentialFromTokens(
      { access_token: access, refresh_token: "r1", id_token: jwt({ email: "a@b.co" }), expires_in: 3600 },
      "crm-1",
    );
    expect(c).toMatchObject({ v: 1, access, refresh: "r1", chatgptAccountId: "acc-1", accountId: "crm-1", email: "a@b.co" });
    expect(c.expires).toBeGreaterThan(Date.now() + 3500_000);
  });

  it("keeps the previous refresh token and email when a refresh omits them", () => {
    const prev = credentialFromTokens({ access_token: access, refresh_token: "r1", expires_in: 60 }, "crm-1");
    const next = credentialFromTokens({ access_token: access, expires_in: 60 }, "crm-1", { ...prev, email: "x@y.z" });
    expect(next.refresh).toBe("r1");
    expect(next.email).toBe("x@y.z");
  });

  it("refuses a token without a ChatGPT account", () => {
    expect(() => credentialFromTokens({ access_token: jwt({}), refresh_token: "r", expires_in: 60 }, "crm")).toThrow(AiError);
  });

  it("round-trips and asks for a new sign-in when damaged", () => {
    const c = credentialFromTokens({ access_token: access, refresh_token: "r1", expires_in: 60 }, "crm-1");
    expect(parseCredential(serializeCredential(c))).toEqual(c);
    try {
      parseCredential("sk-not-a-credential");
      throw new Error("expected a throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AiError);
      expect((err as AiError).code).toBe("invalid_key");
    }
  });

  it("decodes base64url claims", () => {
    expect(jwtClaims(jwt({ a: "ção" }))).toEqual({ a: "ção" });
    expect(jwtClaims("garbage")).toBeNull();
  });
});

describe("readCodexStream", () => {
  it("joins the text deltas and reads the usage", async () => {
    const body =
      event({ type: "response.created" }) +
      event({ type: "response.output_text.delta", delta: "Olá, " }) +
      event({ type: "response.output_text.delta", delta: "tudo bem?" }) +
      event({ type: "response.completed", response: { usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } } });
    await expect(readCodexStream(stream(body))).resolves.toEqual({
      text: "Olá, tudo bem?",
      usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
    });
  });

  it("falls back to the final output and accepts CRLF", async () => {
    const body = event({
      type: "response.completed",
      response: { output: [{ type: "message", content: [{ type: "output_text", text: "Oi" }] }] },
    }).replace(/\n/g, "\r\n");
    await expect(readCodexStream(stream(body))).resolves.toMatchObject({ text: "Oi" });
  });

  it("fails on a failed or cut-off response", async () => {
    await expect(
      readCodexStream(stream(event({ type: "response.failed", response: { error: { message: "quota" } } }))),
    ).rejects.toThrow(/quota/);
    await expect(readCodexStream(stream(event({ type: "response.output_text.delta", delta: "a" })))).rejects.toThrow(
      /interrompida/,
    );
    await expect(
      readCodexStream(
        stream(
          event({ type: "response.output_text.delta", delta: '{"reply":"lon' }) +
            event({ type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }),
        ),
      ),
    ).rejects.toMatchObject({ code: "truncated_response" });
  });
});
