// AG LABS: lean navigation for Modo Assistente (#39 refines it).
import {
  Home,
  MessageSquare,
  Users,
  GitBranch,
  Zap,
  Radio,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface AssistenteNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Other routes that light up this item. */
  also?: string[];
}

export const ASSISTENTE_NAV: AssistenteNavItem[] = [
  { href: "/inicio", label: "Início", icon: Home },
  { href: "/inbox", label: "Conversas", icon: MessageSquare },
  { href: "/contacts", label: "Contatos", icon: Users },
  { href: "/pipelines", label: "Funil", icon: GitBranch },
  {
    href: "/automacoes",
    label: "Automações",
    icon: Zap,
    also: ["/automations", "/flows", "/agents"],
  },
  { href: "/broadcasts", label: "Campanhas", icon: Radio },
];

export const ASSISTENTE_BOTTOM_NAV: AssistenteNavItem[] = [
  { href: "/settings", label: "Configurações", icon: Settings },
];

export const ASSISTENTE_TITLES: Record<string, string> = {
  "/inicio": "Início",
  "/automacoes": "Automações",
};
