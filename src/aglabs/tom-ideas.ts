// AG LABS: what Tom can do, offered as one-click requests on Início and in
// his chat. Each prompt is something Tom finishes with his own tools
// (flow drafts, quick replies, the sales briefing); nothing is saved or
// sent without the user's click on the card he proposes.
import { BarChart3, MessageSquareReply, Users, Workflow, type LucideIcon } from "lucide-react";

export interface TomIdea {
  /** Card and chip label. */
  title: string;
  detail: string;
  /** What is sent to Tom. */
  prompt: string;
  icon: LucideIcon;
}

export const TOM_IDEAS: TomIdea[] = [
  {
    title: "Montar um menu de boas-vindas",
    detail: "Com botões para os assuntos mais comuns",
    prompt: "Monte um menu de boas-vindas com botões para os assuntos mais comuns dos meus clientes.",
    icon: Workflow,
  },
  {
    title: "Quem retomar hoje",
    detail: "Negócios parados e quem parou de responder",
    prompt: "Quem eu preciso retomar hoje e o que devo mandar para cada um?",
    icon: Users,
  },
  {
    title: "Criar respostas rápidas",
    detail: "Para as perguntas que mais chegam",
    prompt: "Crie respostas rápidas para as perguntas que meus clientes mais fazem.",
    icon: MessageSquareReply,
  },
  {
    title: "Analisar o funil",
    detail: "Onde as vendas estão parando",
    prompt: "Como está o meu funil e onde estou perdendo vendas?",
    icon: BarChart3,
  },
];
