"use client";

// AG LABS: immersive onboarding (#36). Full screen, one question at a
// time, asked by the assistant itself. Five steps, each one skippable
// except the first; everything else becomes a card on Início.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { useAssistant } from "@/aglabs/assistant/context";
import { normalizeLook, type AssistantLook } from "@/aglabs/assistant/look";
import { AssistantAvatar, type AvatarState } from "./assistant-avatar";
import { AssistantStudio } from "./assistant-studio";
import { useOnboardingStatus } from "./onboarding-gate";
import { WhatsAppProviderPanel } from "@/components/settings/evolution/whatsapp-provider-panel";

export const GOALS: { id: string; label: string; hint: string }[] = [
  { id: "duvidas", label: "Tirar dúvidas", hint: "Horários, preços, endereço" },
  { id: "agendar", label: "Agendar horários", hint: "Marcar, remarcar, lembrar" },
  { id: "vender", label: "Orçamentos e vendas", hint: "Qualificar e acompanhar" },
  { id: "suporte", label: "Pós-venda e suporte", hint: "Pedidos, trocas, problemas" },
  { id: "organizar", label: "Só organizar", hint: "Eu respondo, você organiza" },
];

const STEPS = ["empresa", "assistente", "whatsapp", "atendimento", "pronto"] as const;
type Step = (typeof STEPS)[number];

export function Onboarding() {
  const router = useRouter();
  const { account, accountId, refreshProfile } = useAuth();
  const { profile, save } = useAssistant();
  const { loaded, pending, later } = useOnboardingStatus();

  // Direct visits: only admins of accounts with the onboarding pending.
  useEffect(() => {
    if (loaded && !pending) router.replace("/inicio");
  }, [loaded, pending, router]);

  const [step, setStep] = useState<Step>("empresa");
  const [company, setCompany] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [look, setLook] = useState<AssistantLook | null>(null);
  const [goals, setGoals] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const companyValue = company ?? account?.name ?? "";
  const summaryValue = summary ?? profile.businessSummary;
  const lookValue = look ?? normalizeLook(profile);
  const goalsValue = goals ?? profile.goals;
  const index = STEPS.indexOf(step);
  const name = lookValue.name || "Tom";

  const go = (delta: number) => setStep(STEPS[Math.min(Math.max(index + delta, 0), STEPS.length - 1)]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      go(1);
    } catch (err) {
      console.error("[aglabs/onboarding] save failed", err);
      toast.error("Não consegui salvar. Tente de novo.");
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    switch (step) {
      case "empresa":
        return run(async () => {
          const trimmed = companyValue.trim();
          if (accountId && trimmed && trimmed !== account?.name) {
            const { error } = await createClient()
              .from("accounts")
              .update({ name: trimmed })
              .eq("id", accountId);
            if (error) throw error;
            await refreshProfile();
          }
          await save({ businessSummary: summaryValue.trim() });
        });
      case "assistente":
        return run(() => save(normalizeLook(lookValue)));
      case "whatsapp":
        return go(1);
      case "atendimento":
        return run(() => save({ goals: goalsValue }));
      case "pronto":
        return run(async () => {
          await save({ onboardingCompletedAt: new Date().toISOString() });
          router.replace("/inicio");
        });
    }
  };

  const skipAll = () => {
    later();
    router.replace("/inicio");
  };

  if (!loaded || !pending) return null;

  const avatarState: AvatarState = busy ? "working" : step === "pronto" ? "done" : "idle";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="flex justify-end px-6 pt-4">
        <Button variant="ghost" size="sm" onClick={skipAll} disabled={busy}>
          Fazer depois
        </Button>
      </div>
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-6 pb-10">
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
          <AssistantAvatar size={step === "pronto" ? 120 : 88} state={avatarState} look={lookValue} />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {TITLES[step](name, companyValue)}
          </h1>
          <p className="max-w-md text-muted-foreground">{SUBTITLES[step](name)}</p>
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

          {step === "assistente" && <AssistantStudio value={lookValue} onChange={setLook} hidePreview />}

          {step === "whatsapp" && (
            <div className="rounded-2xl border border-border p-4 text-left">
              <WhatsAppProviderPanel />
            </div>
          )}

          {step === "atendimento" && (
            <div className="grid gap-3 sm:grid-cols-2">
              {GOALS.map((g) => {
                const on = goalsValue.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setGoals(on ? goalsValue.filter((x) => x !== g.id) : [...goalsValue, g.id])
                    }
                    className={cn(
                      "flex items-start gap-3 rounded-xl border p-4 text-left transition",
                      on ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border"
                      )}
                    >
                      {on && <Check className="size-3.5" />}
                    </span>
                    <span>
                      <span className="block font-medium text-foreground">{g.label}</span>
                      <span className="block text-sm text-muted-foreground">{g.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {step === "pronto" && (
            <ul className="mx-auto flex max-w-sm flex-col gap-2 text-sm text-muted-foreground">
              <li>• Peça o que precisar na tela de Início ou no meu atalho, no canto da tela.</li>
              <li>• Quer todas as ferramentas? Troque para o Modo Avançado no menu do seu perfil.</li>
              <li>• Os próximos passos ficam como cartões no Início.</li>
            </ul>
          )}
        </div>

        <div className="mt-10 flex items-center justify-between gap-3">
          {index > 0 ? (
            <Button variant="ghost" onClick={() => go(-1)} disabled={busy}>
              <ArrowLeft className="size-4" /> Voltar
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {(step === "whatsapp" || step === "atendimento") && (
              <Button variant="ghost" onClick={() => go(1)} disabled={busy}>
                Fazer depois
              </Button>
            )}
            <Button
              onClick={next}
              disabled={busy || (step === "empresa" && !companyValue.trim())}
              size="lg"
            >
              {step === "pronto" ? "Começar" : "Continuar"}
              {step !== "pronto" && <ArrowRight className="size-4" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const TITLES: Record<Step, (name: string, company: string) => string> = {
  empresa: (name) => `Oi, eu me chamo ${name}! Qual é a sua empresa?`,
  assistente: () => "Agora me deixa com a sua cara",
  whatsapp: () => "Vamos conectar o seu WhatsApp",
  atendimento: () => "No atendimento, como posso ajudar?",
  pronto: (_name, company) => (company ? `Tudo pronto, ${company}!` : "Tudo pronto!"),
};

const SUBTITLES: Record<Step, (name: string) => string> = {
  empresa: () => "Com isso eu já consigo te ajudar melhor desde o primeiro dia.",
  assistente: () => "Escolha meu nome, formato e cor. Dá para mudar depois.",
  whatsapp: () => "Leia o QR Code com o celular da empresa. Se preferir, faça isso depois.",
  atendimento: () => "Escolha uma ou mais opções. Eu preparo o atendimento com base nelas.",
  pronto: () => "Vou ficar com você em todas as telas.",
};
