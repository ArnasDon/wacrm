// AG LABS: Automações hub (Modo Assistente). Flows, automations and
// AI agents stay the upstream screens; this page only routes to them.
import Link from "next/link";
import { Workflow, Zap, Bot } from "lucide-react";

const CARDS = [
  {
    href: "/flows",
    icon: Workflow,
    title: "Fluxos de conversa",
    text: "Conversas guiadas com perguntas e opções, como um menu de atendimento.",
  },
  {
    href: "/automations",
    icon: Zap,
    title: "Automações",
    text: "Quando algo acontece, faça algo: etiquetar, mover no funil, enviar mensagem.",
  },
  {
    href: "/agents",
    icon: Bot,
    title: "Agentes de atendimento",
    text: "IA que responde seus clientes no WhatsApp com a voz da sua empresa.",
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
            className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/40 hover:bg-muted/40"
          >
            <c.icon className="size-6 text-primary" />
            <p className="font-semibold text-foreground">{c.title}</p>
            <p className="text-sm text-muted-foreground">{c.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
