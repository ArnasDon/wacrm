"use client";

// AG LABS: immersive onboarding (#36). Full screen, one question at a
// time, asked by the assistant itself: the company, the WhatsApp and the
// AI (ChatGPT subscription or an API key), then done. It opens on the
// first step not done yet; steps done elsewhere (WhatsApp connected, AI
// connected on the agent page) are skipped.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { useAssistant, type OnboardingStep } from "@/aglabs/assistant/context";
import { AssistantAvatar, type AvatarState } from "./assistant-avatar";
import { refreshSetup, useOnboardingStatus } from "./onboarding-gate";
import { WhatsAppProviderPanel } from "@/components/settings/evolution/whatsapp-provider-panel";
import { AiConnect } from "./ai-connect";

/** What the AI helps with in customer service: everything, no question asked. */
const ALL_GOALS = ["duvidas", "agendar", "vender", "suporte"];

const STEPS = ["empresa", "whatsapp", "ia", "pronto"] as const;
type Step = (typeof STEPS)[number];

export function Onboarding() {
  const router = useRouter();
  const { account, accountId, refreshProfile } = useAuth();
  const { profile, save } = useAssistant();
  const { loaded, pending, later, progress } = useOnboardingStatus();

  const [step, setStep] = useState<Step | null>(null);

  // Direct visits: only admins of accounts with the onboarding pending.
  // Once started it stays open, even when the last step completes the setup.
  useEffect(() => {
    if (loaded && !pending && step === null) router.replace("/inicio");
  }, [loaded, pending, step, router]);
  const [company, setCompany] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [iaConnected, setIaConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  // Open on the first step not done yet, once.
  useEffect(() => {
    if (step === null && loaded && pending) setStep(progress.missing[0] ?? "pronto");
  }, [step, loaded, pending, progress.missing]);

  const companyValue = company ?? account?.name ?? "";
  const summaryValue = summary ?? profile.businessSummary;
  const name = profile.name;

  if (step === null) return null;

  const index = STEPS.indexOf(step);
  // Forward skips what is already done; back goes one step.
  const forward = () => {
    const next = STEPS.slice(index + 1).find((s) => s === "pronto" || !progress.done[s]);
    setStep(next ?? "pronto");
  };
  const mark = (s: OnboardingStep) =>
    profile.onboardingDone.includes(s) ? [...profile.onboardingDone] : [...profile.onboardingDone, s];

  const run = async (work: () => Promise<void>, onError = "Não consegui salvar. Tente de novo.") => {
    setBusy(true);
    try {
      await work();
      forward();
    } catch (err) {
      console.error("[aglabs/onboarding] step failed", err);
      toast.error(err instanceof Error && err.message ? err.message : onError);
    } finally {
      setBusy(false);
    }
  };

  const saveCompany = () =>
    run(async () => {
      const trimmed = companyValue.trim();
      if (accountId && trimmed && trimmed !== account?.name) {
        const { error } = await createClient().from("accounts").update({ name: trimmed }).eq("id", accountId);
        if (error) throw new Error("Não consegui salvar o nome da empresa.");
        await refreshProfile();
      }
      await save({ businessSummary: summaryValue.trim(), onboardingDone: mark("empresa") });
    });

  // The connection saves itself; this records the step.
  const iaDone = async () => {
    setIaConnected(true);
    refreshSetup();
    try {
      await save({ onboardingDone: mark("ia") });
    } catch (err) {
      console.error("[aglabs/onboarding] could not record the AI step", err);
    }
  };

  const finish = () =>
    run(async () => {
      await save({
        onboardingCompletedAt: new Date().toISOString(),
        ...(profile.goals.length === 0 && { goals: ALL_GOALS }),
      });
      router.replace("/inicio");
    });

  const next = () => {
    switch (step) {
      case "empresa":
        return saveCompany();
      case "whatsapp":
        refreshSetup();
        return forward();
      case "ia":
        return forward();
      case "pronto":
        return finish();
    }
  };

  const skipAll = () => {
    later();
    router.replace("/inicio");
  };

  const avatarState: AvatarState = busy ? "working" : step === "pronto" ? "done" : "idle";
  const canContinue =
    !busy &&
    (step !== "empresa" || !!companyValue.trim()) &&
    (step !== "ia" || iaConnected || progress.done.ia);
  const left = progress.missing.filter((s) => s !== "empresa");

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="flex h-12 justify-end px-6 pt-4">
        {step !== "pronto" && (
          <Button variant="ghost" size="sm" onClick={skipAll} disabled={busy}>
            Fazer depois
          </Button>
        )}
      </div>
      <div
        className={cn("mx-auto flex w-full flex-1 flex-col px-6 pb-10", step === "whatsapp" ? "max-w-4xl" : "max-w-xl")}
      >
        <div className="mb-10 flex items-center justify-center gap-2" aria-label={`Passo ${index + 1} de ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <span
              key={s}
              className={cn(
                "h-1.5 rounded-full transition-all",
                i === index ? "w-8 bg-primary" : i < index ? "w-4 bg-primary/50" : "w-4 bg-muted"
              )}
            />
          ))}
        </div>

        <div className="flex flex-col items-center gap-4 text-center">
          <AssistantAvatar size={step === "pronto" ? 120 : 88} state={avatarState} />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {TITLES[step](name, companyValue)}
          </h1>
          {SUBTITLES[step] && <p className="max-w-md text-muted-foreground">{SUBTITLES[step]}</p>}
        </div>

        <div className="mt-8 flex-1">
          {step === "empresa" && (
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="aglabs-company">Nome da empresa</Label>
                <Input
                  id="aglabs-company"
                  autoFocus
                  value={companyValue}
                  maxLength={80}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Ex.: Barbearia do Zé"
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="aglabs-summary">Em uma frase, o que vocês fazem? (opcional)</Label>
                <Textarea
                  id="aglabs-summary"
                  value={summaryValue}
                  maxLength={1000}
                  rows={3}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Ex.: Barbearia em Rio Verde, corte e barba com hora marcada."
                />
              </div>
            </div>
          )}

          {step === "whatsapp" && (
            <div className="rounded-2xl border border-border p-4 text-left">
              <WhatsAppProviderPanel />
            </div>
          )}

          {step === "ia" && (
            <AiConnect
              about={summaryValue.trim() ? `${companyValue.trim()}: ${summaryValue.trim()}` : null}
              onConnected={iaDone}
            />
          )}

          {step === "pronto" && (
            <ul className="mx-auto flex max-w-sm flex-col gap-2 text-sm text-muted-foreground">
              <li>• Peça o que precisar no Início ou na tela do {name}.</li>
              <li>• Todas as ferramentas ficam no Modo avançado, no menu do seu perfil.</li>
              {left.length > 0 && (
                <li>
                  • Ficou para depois: {left.map((s) => (s === "whatsapp" ? "conectar o WhatsApp" : "conectar a IA")).join(" e ")}. O
                  Você pode retomar pelo aviso no Início.
                </li>
              )}
            </ul>
          )}
        </div>

        <div className="mt-10 flex items-center justify-between gap-3">
          {index > 0 ? (
            <Button variant="ghost" onClick={() => setStep(STEPS[index - 1])} disabled={busy}>
              <ArrowLeft className="size-4" /> Voltar
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {(step === "whatsapp" || step === "ia") && (
              <Button variant="ghost" onClick={forward} disabled={busy}>
                Pular
              </Button>
            )}
            <Button onClick={next} disabled={!canContinue} size="lg">
              {step === "pronto" ? "Começar" : "Continuar"}
              {step !== "pronto" && !busy && <ArrowRight className="size-4" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const TITLES: Record<Step, (name: string, company: string) => string> = {
  empresa: (name) => `Oi, eu me chamo ${name}! Qual é a sua empresa?`,
  whatsapp: () => "Vamos conectar o seu WhatsApp",
  ia: () => "Vamos conectar a IA",
  pronto: (_name, company) => (company ? `Tudo pronto, ${company}!` : "Tudo pronto!"),
};

const SUBTITLES: Record<Step, string | null> = {
  empresa: "Com isso eu já consigo te ajudar melhor desde o primeiro dia.",
  whatsapp: "Leia o QR Code com o celular da empresa. Se preferir, faça isso depois.",
  ia: "Use a sua assinatura do ChatGPT ou uma chave de API. Tudo fica guardado com criptografia.",
  pronto: null,
};
