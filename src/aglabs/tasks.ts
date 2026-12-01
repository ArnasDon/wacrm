// AG LABS: common tasks offered on Início and in the assistant panel.
// Each links to the screen that does it today; #38 turns them into
// assistant requests.
import { MessageSquareText, Radio, Workflow, Bot, type LucideIcon } from "lucide-react";

export interface Task {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
}

export const TASKS: Task[] = [
  {
    title: "Responder conversas",
    description: "Veja quem está esperando resposta",
    href: "/inbox",
    icon: MessageSquareText,
  },
  {
    title: "Criar mensagem de boas-vindas",
    description: "Um fluxo que recebe quem chega",
    href: "/flows",
    icon: Workflow,
  },
  {
    title: "Fazer uma campanha",
    description: "Envie uma mensagem para uma lista",
    href: "/broadcasts",
    icon: Radio,
  },
  {
    title: "Montar um agente de atendimento",
    description: "Responde seus clientes com IA",
    href: "/agents",
    icon: Bot,
  },
];
