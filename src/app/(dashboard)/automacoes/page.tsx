// AG LABS: Automações hub (Modo Assistente). Flows and automations stay
// the upstream screens; the customer-service agent has its own page
// (/agente), also in the sidebar with its avatar.
import Link from "next/link";
import type { ReactNode } from "react";
import { Workflow, Zap } from "lucide-react";
import { AgentAvatar } from "@/aglabs/components/assistant-avatar";

const CARDS: { href: string; icon: ReactNode; title: string; text: string }[] = [
  {
    href: "/flows",
    icon: <Workflow className="size-6 text-primary" />,
    title: "Fluxos de conversa",
    text: "Conversas guiadas com perguntas e opções, como um menu de atendimento.",
  },
  {
    href: "/automations",
    icon: <Zap className="size-6 text-primary" />,
    title: "Automações",
    text: "Quando algo acontece, faça algo: etiquetar, mover no funil, enviar mensagem.",
  },
  {
    href: "/agente",
    icon: <AgentAvatar size={28} decorative />,
    title: "Agente de atendimento",
    text: "Treine seu agente para responder seus clientes no WhatsApp com a voz da empresa.",
  },
];

export default function AutomacoesPage() {
  return (
    <div className="mx-auto max-w-4xl py-6">
      <p className="mb-6 text-muted-foreground">O que você quer configurar?</p>
      <div className="grid gap-4 md:grid-cols-3">
        {CARDS.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="aglabs-avatar-host flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/40 hover:bg-muted/40"
          >
            <span className="flex h-7 items-center">{c.icon}</span>
            <p className="font-semibold text-foreground">{c.title}</p>
            <p className="text-sm text-muted-foreground">{c.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
