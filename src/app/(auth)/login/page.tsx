"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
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
import { ArrowLeft, MessageSquare, UsersRound } from "lucide-react";

// `useSearchParams` opts the component out of static prerendering
// unless it sits under a Suspense boundary. We split the form into
// a child component so the outer page can prerender the chrome
// (background, card frame) while the form hydrates with the query
// string on the client.
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginPageInner />
    </Suspense>
  );
}

function LoginPageInner() {
  const searchParams = useSearchParams();
  // Forwarded from `/join/<token>` when the visitor already has an
  // account. After a successful sign-in we send them to the join
  // page to accept rather than to /dashboard.
  const inviteToken = searchParams.get("invite");
  const t = useTranslations("LoginPage");
  // Set by /auth/callback when an emailed link (confirmation, password
  // reset) could not be turned into a session — see src/lib/auth/callback.ts.
  const linkError = searchParams.get("error");
  const linkErrorMessage =
    linkError === "link_expired"
      ? t("linkExpired")
      : linkError === "link_invalid"
        ? t("linkInvalid")
        : null;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const supabase = createClient();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    // Full-page navigation (not router.push) so the browser issues a
    // fresh top-level request that carries the just-written Supabase
    // auth cookies to the middleware gating /dashboard. A soft
    // client-side navigation can reach the protected route before the
    // server observes the new session, so the middleware bounces it
    // back to /login — which looks like the page "just refreshing"
    // instead of signing in (issue #365). Mirrors the deliberate full
    // reload the invite-accept flow already uses in join/[token].
    const destination = inviteToken
      ? `/join/${encodeURIComponent(inviteToken)}`
      : "/dashboard";
    window.location.href = destination;
  };

  return (
    <div className="relative grid min-h-screen place-items-center bg-[#f7f6f0] px-4 py-10 text-[#183b36]">
      <Link href="/" className="absolute top-6 left-6 inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-[#236b57] hover:bg-[#e6eddf]"><ArrowLeft size={16} /> Back to home</Link>
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#dcded2] bg-[#fffdf7] md:grid-cols-2">
      <div className="hidden min-h-[500px] flex-col justify-between bg-[#183b36] bg-[url('/images/chat-master-final-dark.svg')] bg-[length:180px_auto] bg-[right_2rem_bottom_2rem] bg-no-repeat p-8 text-white md:flex"><div><img src="/images/v2 with text to the right.svg" alt="Chat Master" className="h-8 w-auto brightness-0 invert" /><p className="mt-8 max-w-sm text-3xl font-bold leading-tight">Reply to customers while you sleep.</p></div><div className="rounded-2xl bg-white/10 p-4 text-sm"><p className="text-white/70">Amina · WhatsApp</p><p className="mt-2 rounded-xl bg-white px-3 py-2 text-[#183b36]">Hi, is my order ready for pickup?</p><p className="mt-2 ml-6 rounded-xl bg-[#dce9d3] px-3 py-2 text-[#183b36]">It’s packed and ready. We’ll see you soon.</p></div></div>
      <Card className="w-full border-0 bg-transparent shadow-none">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-[#eaf0e2]">
            {inviteToken ? (
              <UsersRound className="h-6 w-6 text-[#236b57]" />
            ) : (
              <img src="/images/v2 icon.svg" alt="Logo" className="h-7 w-7" />
            )}
          </div>
          <CardTitle className="text-xl text-[#183b36]">
            {inviteToken ? t('titleAccept') : t('titleWelcome')}
          </CardTitle>
          <CardDescription className="text-[#49655e]">
            {inviteToken
              ? t('descAccept')
              : t('descWelcome')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLogin} className="flex flex-col gap-4">
            {linkErrorMessage && !error && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
                {linkErrorMessage}
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-[#49655e]">
                {t('emailLabel')}
              </Label>
              <Input
                id="email"
                type="email"
                placeholder={t('emailPlaceholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="border-[#cbd9c8] !bg-white text-[#183b36] placeholder:text-[#49655e] focus-visible:border-[#236b57] focus-visible:ring-[#236b57]/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-[#49655e]">
                {t('passwordLabel')}
              </Label>
              <Input
                id="password"
                type="password"
                placeholder={t('passwordPlaceholder')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="border-[#cbd9c8] !bg-white text-[#183b36] placeholder:text-[#49655e] focus-visible:border-[#236b57] focus-visible:ring-[#236b57]/20"
              />
              {/* Below the input so Tab goes email -> password -> link. */}
              <Link
                href="/forgot-password"
                className="self-end text-sm text-[#236b57] hover:text-[#183b36]"
              >
                {t('forgotPassword')}
              </Link>
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="mt-2 h-10 w-full bg-[#183b36] text-white hover:bg-[#236b57] disabled:opacity-50"
            >
              {loading ? t('signingIn') : t('signIn')}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-[#49655e]">
            {t('noAccount')}{" "}
            <Link
              href={
                inviteToken
                  ? `/signup?invite=${encodeURIComponent(inviteToken)}`
                  : "/signup"
              }
              className="text-[#236b57] hover:text-[#183b36]"
            >
              {t('createAccount')}
            </Link>
          </p>
        </CardContent>
      </Card></div>
    </div>
  );
}
