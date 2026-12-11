import { SignupClosed } from "@/components/auth/signup-closed";
import { SignupForm } from "@/components/auth/signup-form";
import { isInvitationRedeemable } from "@/lib/auth/invited-signup";
import {
  isSignupEnabled,
  resolveSignupMode,
  type SignupMode,
} from "@/lib/auth/signup-policy";
import { createClient } from "@/lib/supabase/server";

interface SignupPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

async function resolvePageMode(inviteToken: string | null): Promise<SignupMode> {
  const signupEnabled = isSignupEnabled();
  if (signupEnabled || !inviteToken) {
    return resolveSignupMode(signupEnabled, false);
  }
  const supabase = await createClient();
  return resolveSignupMode(
    false,
    await isInvitationRedeemable(supabase, inviteToken),
  );
}

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const { invite } = await searchParams;
  const inviteToken = typeof invite === "string" && invite ? invite : null;
  const mode = await resolvePageMode(inviteToken);

  if (mode === "closed") return <SignupClosed />;
  return <SignupForm inviteToken={inviteToken} mode={mode} />;
}
