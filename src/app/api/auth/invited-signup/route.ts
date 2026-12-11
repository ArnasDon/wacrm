import { NextResponse } from "next/server";

import { hashInviteToken } from "@/lib/auth/invitations";
import {
  createInvitedUser,
  isInvitationRedeemable,
  parseInvitedSignupInput,
  type InvitedSignupInput,
} from "@/lib/auth/invited-signup";
import { isSignupEnabled } from "@/lib/auth/signup-policy";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";

const t = getT("SignupProtection");

const INVALID_FIELD_KEY: Record<keyof InvitedSignupInput, string> = {
  inviteToken: "inviteInvalid",
  email: "invalidEmail",
  password: "invalidPassword",
  fullName: "invalidFullName",
};

export async function POST(request: Request) {
  if (isSignupEnabled()) {
    return NextResponse.json({ error: t("notAvailable") }, { status: 404 });
  }

  const ipLimit = checkRateLimit(
    `invited-signup:ip:${getClientIp(request)}`,
    RATE_LIMITS.invitedSignupIp,
  );
  if (!ipLimit.success) return rateLimitResponse(ipLimit);

  const parsed = parseInvitedSignupInput(
    await request.json().catch(() => null),
  );
  if (!parsed.ok) {
    return NextResponse.json(
      { error: t(INVALID_FIELD_KEY[parsed.field]) },
      { status: 400 },
    );
  }
  const { input } = parsed;

  const inviteLimit = checkRateLimit(
    `invited-signup:invite:${hashInviteToken(input.inviteToken)}`,
    RATE_LIMITS.invitedSignupInvite,
  );
  if (!inviteLimit.success) return rateLimitResponse(inviteLimit);

  const supabase = await createClient();
  if (!(await isInvitationRedeemable(supabase, input.inviteToken))) {
    return NextResponse.json({ error: t("inviteInvalid") }, { status: 403 });
  }

  const result = await createInvitedUser(supabaseAdmin(), input);
  if (result === "weak_password") {
    return NextResponse.json({ error: t("weakPassword") }, { status: 400 });
  }
  if (result === "failed") {
    return NextResponse.json({ error: t("signupFailed") }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
