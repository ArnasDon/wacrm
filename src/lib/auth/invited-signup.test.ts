import { describe, expect, it, vi } from "vitest";

import {
  createInvitedUser,
  isInvitationRedeemable,
  parseInvitedSignupInput,
} from "./invited-signup";
import { hashInviteToken } from "./invitations";

const VALID_TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";

const validBody = {
  inviteToken: VALID_TOKEN,
  email: " Person@Example.com ",
  password: "secret-pass",
  fullName: " Ada Lovelace ",
};

describe("parseInvitedSignupInput", () => {
  it("normalises a valid body", () => {
    expect(parseInvitedSignupInput(validBody)).toEqual({
      ok: true,
      input: {
        inviteToken: VALID_TOKEN,
        email: "person@example.com",
        password: "secret-pass",
        fullName: "Ada Lovelace",
      },
    });
  });

  it.each([
    [null, "inviteToken"],
    [{ ...validBody, inviteToken: "short" }, "inviteToken"],
    [{ ...validBody, inviteToken: "../../etc/passwd/aaaaaaaaaaaa" }, "inviteToken"],
    [{ ...validBody, email: "not-an-email" }, "email"],
    [{ ...validBody, email: `${"a".repeat(250)}@x.io` }, "email"],
    [{ ...validBody, password: "12345" }, "password"],
    [{ ...validBody, password: "x".repeat(73) }, "password"],
    [{ ...validBody, password: 123456 }, "password"],
    [{ ...validBody, fullName: "   " }, "fullName"],
    [{ ...validBody, fullName: "x".repeat(201) }, "fullName"],
  ])("rejects %j on %s", (body, field) => {
    expect(parseInvitedSignupInput(body)).toEqual({ ok: false, field });
  });
});

function fakeRpc(result: { data: unknown; error: { code: string } | null }) {
  const rpc = vi.fn(async () => result);
  return { client: { rpc } as never, rpc };
}

describe("isInvitationRedeemable", () => {
  it("looks the invite up by its hash and accepts ok:true", async () => {
    const { client, rpc } = fakeRpc({ data: { ok: true }, error: null });
    await expect(isInvitationRedeemable(client, VALID_TOKEN)).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("peek_invitation", {
      p_token_hash: hashInviteToken(VALID_TOKEN),
    });
  });

  it.each(["used", "expired", "not_found"])("refuses a %s invite", async (reason) => {
    const { client } = fakeRpc({ data: { ok: false, reason }, error: null });
    await expect(isInvitationRedeemable(client, VALID_TOKEN)).resolves.toBe(false);
  });

  it("fails closed when the lookup errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeRpc({ data: null, error: { code: "XX000" } });
    await expect(isInvitationRedeemable(client, VALID_TOKEN)).resolves.toBe(false);
  });

  it("does not query for a malformed token", async () => {
    const { client, rpc } = fakeRpc({ data: { ok: true }, error: null });
    await expect(isInvitationRedeemable(client, "nope")).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

function fakeAdmin(error: { code?: string; status?: number } | null) {
  const createUser = vi.fn(async () => ({ data: { user: null }, error }));
  return { client: { auth: { admin: { createUser } } } as never, createUser };
}

const input = {
  inviteToken: VALID_TOKEN,
  email: "person@example.com",
  password: "secret-pass",
  fullName: "Ada Lovelace",
};

describe("createInvitedUser", () => {
  it("creates an unconfirmed user carrying the full name", async () => {
    const { client, createUser } = fakeAdmin(null);
    await expect(createInvitedUser(client, input)).resolves.toBe("created");
    expect(createUser).toHaveBeenCalledWith({
      email: "person@example.com",
      password: "secret-pass",
      email_confirm: false,
      user_metadata: { full_name: "Ada Lovelace" },
    });
  });

  it("reports an existing email the same way as success to the caller", async () => {
    const { client } = fakeAdmin({ code: "email_exists", status: 422 });
    await expect(createInvitedUser(client, input)).resolves.toBe("exists");
  });

  it("surfaces a weak password", async () => {
    const { client } = fakeAdmin({ code: "weak_password", status: 422 });
    await expect(createInvitedUser(client, input)).resolves.toBe("weak_password");
  });

  it("logs only the error code and status on other failures", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeAdmin({ code: "unexpected_failure", status: 500 });
    await expect(createInvitedUser(client, input)).resolves.toBe("failed");
    expect(JSON.stringify(log.mock.calls)).not.toContain("person@example.com");
  });
});
