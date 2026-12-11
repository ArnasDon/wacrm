import type { SupabaseClient } from "@supabase/supabase-js";

import { hashInviteToken } from "@/lib/auth/invitations";

const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_FULL_NAME_LENGTH = 200;
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 72;

export interface InvitedSignupInput {
  inviteToken: string;
  email: string;
  password: string;
  fullName: string;
}

export type ParseResult =
  | { ok: true; input: InvitedSignupInput }
  | { ok: false; field: keyof InvitedSignupInput };

export type CreateInvitedUserResult =
  | { status: "created"; userId: string }
  | { status: "exists" }
  | { status: "weak_password" }
  | { status: "failed" };

export type RedeemForNewUserResult =
  | "redeemed"
  | "invite_unavailable"
  | "user_not_eligible"
  | "failed";

const REDEEM_RESULTS: ReadonlySet<string> = new Set([
  "redeemed",
  "invite_unavailable",
  "user_not_eligible",
]);

function asTrimmedString(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

export function parseInvitedSignupInput(body: unknown): ParseResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, field: "inviteToken" };
  }
  const raw = body as Record<string, unknown>;

  const inviteToken = asTrimmedString(raw.inviteToken);
  if (!inviteToken || !INVITE_TOKEN_PATTERN.test(inviteToken)) {
    return { ok: false, field: "inviteToken" };
  }

  const email = asTrimmedString(raw.email)?.toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return { ok: false, field: "email" };
  }

  const password = raw.password;
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return { ok: false, field: "password" };
  }

  const fullName = asTrimmedString(raw.fullName);
  if (!fullName || fullName.length > MAX_FULL_NAME_LENGTH) {
    return { ok: false, field: "fullName" };
  }

  return { ok: true, input: { inviteToken, email, password, fullName } };
}

export async function isInvitationRedeemable(
  supabase: Pick<SupabaseClient, "rpc">,
  inviteToken: string,
): Promise<boolean> {
  if (!INVITE_TOKEN_PATTERN.test(inviteToken)) return false;
  const { data, error } = await supabase.rpc("peek_invitation", {
    p_token_hash: hashInviteToken(inviteToken),
  });
  if (error) {
    console.error("[invited-signup] peek failed:", error.code);
    return false;
  }
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { ok?: unknown }).ok === true
  );
}

export async function createInvitedUser(
  admin: Pick<SupabaseClient, "auth">,
  input: InvitedSignupInput,
): Promise<CreateInvitedUserResult> {
  const { data, error } = await admin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: false,
    user_metadata: { full_name: input.fullName },
  });
  if (!error && data.user) return { status: "created", userId: data.user.id };
  if (error?.code === "email_exists" || error?.code === "user_already_exists") {
    return { status: "exists" };
  }
  if (error?.code === "weak_password") return { status: "weak_password" };
  console.error("[invited-signup] createUser failed:", {
    code: error?.code,
    status: error?.status,
  });
  return { status: "failed" };
}

export async function redeemInvitationForNewUser(
  admin: Pick<SupabaseClient, "rpc">,
  inviteToken: string,
  userId: string,
): Promise<RedeemForNewUserResult> {
  const { data, error } = await admin.rpc("redeem_invitation_for_new_user", {
    p_token_hash: hashInviteToken(inviteToken),
    p_user_id: userId,
  });
  if (error) {
    console.error("[invited-signup] redeem failed:", error.code);
    return "failed";
  }
  return typeof data === "string" && REDEEM_RESULTS.has(data)
    ? (data as RedeemForNewUserResult)
    : "failed";
}

export async function discardNewUser(
  admin: Pick<SupabaseClient, "auth">,
  userId: string,
): Promise<void> {
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    console.error("[invited-signup] discarding new user failed:", {
      code: error.code,
      status: error.status,
    });
  }
}
