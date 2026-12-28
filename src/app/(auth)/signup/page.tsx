"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ArrowLeft, MessageSquare, CheckCircle, UsersRound } from "lucide-react";

// `useSearchParams` opts the component out of static prerendering
// unless wrapped in Suspense — same pattern as /login.
export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupPageInner />
    </Suspense>
  );
}

function SignupPageInner() {
  const searchParams = useSearchParams();
  // When the user lands here from `/join/<token>` we carry the
  // invite token in the query so it survives the signup → email
  // verification → redirect round-trip. `emailRedirectTo` below
  // sends the verified user to /join/<token> so they land on the
  // redeem step instead of being dropped on /dashboard.
  const inviteToken = searchParams.get("invite");
  const t = useTranslations("SignupPage");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const supabase = createClient();

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("passwordsMismatch"));
      return;
    }

    if (password.length < 6) {
      setError(t("passwordTooShort"));
      return;
    }

    setLoading(true);

    // Always name our own origin as the place the confirmation link
    // returns to. Previously this was left unset unless an invite was
    // involved, so Supabase fell back to its Site URL — which on a
    // freshly-created or self-hosted project is `http://localhost:3000`
    // (issue #595) — and even when the Site URL was right the link
    // landed on `/` with an unexchanged `?code=`, so the user had to
    // sign in again after verifying. /auth/callback exchanges the link
    // for a session and forwards to `next` (issue #592). Supabase still
    // has to allow this origin under Authentication → URL Configuration
    // → Redirect URLs; see docs/auth-emails.md.
    const next = inviteToken
      ? `/join/${encodeURIComponent(inviteToken)}`
      : "/dashboard";
    const emailRedirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
        },
        emailRedirectTo,
      },
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    setSuccess(true);
    setLoading(false);
  };

  if (success) {
    return (
      <div className="relative grid min-h-screen place-items-center bg-[#f7f6f0] px-4 py-10 text-[#183b36]">
        <Link href="/" className="absolute top-6 left-6 inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-[#236b57] hover:bg-[#e6eddf]"><ArrowLeft size={16} /> Back to home</Link>
        <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#dcded2] bg-[#fffdf7] md:grid-cols-2"><div className="hidden min-h-[500px] flex-col justify-between bg-[#183b36] bg-[url('/images/chat-master-final-dark.svg')] bg-[length:180px_auto] bg-[right_2rem_bottom_2rem] bg-no-repeat p-8 text-white md:flex"><div><img src="/images/v2 with text to the right.svg" alt="Chat Master" className="h-8 w-auto brightness-0 invert" /><p className="mt-8 max-w-sm text-3xl font-bold leading-tight">Reply to customers while you sleep.</p></div><div className="rounded-2xl bg-white/10 p-4 text-sm"><p className="text-white/70">Chat Master assistant</p><p className="mt-2 rounded-xl bg-[#dce9d3] px-3 py-2 text-[#183b36]">Thanks for reaching out. We’ll help you shortly.</p></div></div><Card className="w-full border-0 bg-transparent shadow-none">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-[#eaf0e2]">
              <CheckCircle className="h-6 w-6 text-[#236b57]" />
            </div>
            <CardTitle className="text-xl text-foreground">
              {t("checkEmailTitle")}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t.rich("checkEmailDesc", {
                email,
                strong: (chunks) => (
                  <span className="text-foreground">{chunks}</span>
                ),
              })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              href={
                inviteToken
                  ? `/login?invite=${encodeURIComponent(inviteToken)}`
                  : "/login"
              }
            >
              <Button
                variant="outline"
                className="w-full border-border text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {t("backToSignIn")}
              </Button>
            </Link>
          </CardContent>
        </Card></div>
      </div>
    );
  }

  return (
    <div className="relative grid min-h-screen place-items-center bg-[#f7f6f0] px-4 py-10 text-[#183b36]">
      <Link href="/" className="absolute top-6 left-6 inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-[#236b57] hover:bg-[#e6eddf]"><ArrowLeft size={16} /> Back to home</Link>
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#dcded2] bg-[#fffdf7] md:grid-cols-2"><div className="hidden min-h-[500px] flex-col justify-between bg-[#183b36] bg-[url('/images/chat-master-final-dark.svg')] bg-[length:180px_auto] bg-[right_2rem_bottom_2rem] bg-no-repeat p-8 text-white md:flex"><div><img src="/images/v2 with text to the right.svg" alt="Chat Master" className="h-8 w-auto brightness-0 invert" /><p className="mt-8 max-w-sm text-3xl font-bold leading-tight">Reply to customers while you sleep.</p></div><div className="rounded-2xl bg-white/10 p-4 text-sm"><p className="text-white/70">Chat Master assistant</p><p className="mt-2 rounded-xl bg-[#dce9d3] px-3 py-2 text-[#183b36]">Your workspace is ready when you are.</p></div></div><Card className="w-full border-0 bg-transparent shadow-none">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-[#eaf0e2]">
            {inviteToken ? (
              <UsersRound className="h-6 w-6 text-[#236b57]" />
            ) : (
              <img src="/images/v2 icon.svg" alt="Logo" className="h-7 w-7" />
            )}
          </div>
          <CardTitle className="text-xl text-[#183b36]">
            {inviteToken ? t("titleJoin") : t("title")}
          </CardTitle>
          <CardDescription className="text-[#49655e]">
            {inviteToken ? t("descJoin") : t("desc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSignup} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName" className="text-muted-foreground">
                {t("fullNameLabel")}
              </Label>
              <Input
                id="fullName"
                type="text"
                placeholder={t("fullNamePlaceholder")}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="border-[#cbd9c8] !bg-white text-[#183b36] placeholder:text-[#49655e] focus-visible:border-[#236b57] focus-visible:ring-[#236b57]/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-muted-foreground">
                {t("emailLabel")}
              </Label>
              <Input
                id="email"
                type="email"
                placeholder={t("emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="border-[#cbd9c8] !bg-white text-[#183b36] placeholder:text-[#49655e] focus-visible:border-[#236b57] focus-visible:ring-[#236b57]/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-muted-foreground">
                {t("passwordLabel")}
              </Label>
              <Input
                id="password"
                type="password"
                placeholder={t("passwordPlaceholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="border-[#cbd9c8] !bg-white text-[#183b36] placeholder:text-[#49655e] focus-visible:border-[#236b57] focus-visible:ring-[#236b57]/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="confirmPassword" className="text-muted-foreground">
                {t("confirmPasswordLabel")}
              </Label>
              <Input
                id="confirmPassword"
                type="password"
                placeholder={t("confirmPasswordPlaceholder")}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="border-[#cbd9c8] !bg-white text-[#183b36] placeholder:text-[#49655e] focus-visible:border-[#236b57] focus-visible:ring-[#236b57]/20"
              />
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="mt-2 h-10 w-full bg-[#183b36] text-white hover:bg-[#236b57] disabled:opacity-50"
            >
              {loading ? t("creating") : t("submit")}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-[#49655e]">
            {t("haveAccount")}{" "}
            <Link
              href={
                inviteToken
                  ? `/login?invite=${encodeURIComponent(inviteToken)}`
                  : "/login"
              }
              className="text-[#236b57] hover:text-[#183b36]"
            >
              {t("signIn")}
            </Link>
          </p>
        </CardContent>
      </Card></div>
    </div>
  );
}
