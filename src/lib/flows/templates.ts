/**
 * Starter flow templates.
 *
 * Three pre-canned flows users can clone with one click instead of
 * building from scratch. Each template is a plain JS object describing
 * the same shape `/api/flows` PUT accepts — name, trigger config,
 * entry_node_id, fallback_policy, nodes[] — keyed by a stable
 * `slug`.
 *
 * The clone path (`/api/flows` POST with `template_slug`) creates a
 * NEW flow_row + flow_nodes rows for the user. `node_key`s are kept
 * verbatim (they're stable strings, not UUIDs, so cloning never
 * needs to rewrite edge references).
 *
 * Choosing a single static module over a DB-backed gallery for v1
 * because: (a) the set is small and changes with code releases, not
 * data; (b) keeps templates portable across self-hosted instances
 * without migrations; (c) editing in source is the lowest-friction
 * way to add the next template.
 */

import type {
  CollectInputNodeConfig,
  ConditionNodeConfig,
  HandoffNodeConfig,
  KeywordTriggerConfig,
  SendButtonsNodeConfig,
  SendListNodeConfig,
  SendMessageNodeConfig,
  StartNodeConfig,
} from "./types";

export type FlowTemplateNodeType =
  | "start"
  | "send_message"
  | "send_buttons"
  | "send_list"
  | "collect_input"
  | "condition"
  | "set_tag"
  | "handoff"
  | "end";

export interface FlowTemplateNode {
  node_key: string;
  node_type: FlowTemplateNodeType;
  config:
    | StartNodeConfig
    | SendMessageNodeConfig
    | SendButtonsNodeConfig
    | SendListNodeConfig
    | CollectInputNodeConfig
    | ConditionNodeConfig
    | HandoffNodeConfig
    | Record<string, unknown>;
}

export interface FlowTemplate {
  slug: string;
  name: string;
  description: string;
  /** Used by the gallery to surface a relevant icon. lucide-react name. */
  icon: "MessageSquare" | "HelpCircle" | "UserPlus";
  trigger_type: "keyword" | "first_inbound_message" | "manual";
  trigger_config: KeywordTriggerConfig | Record<string, unknown>;
  entry_node_id: string;
  nodes: FlowTemplateNode[];
}

// ============================================================
// 1. Welcome menu — the example from the owner's brief
// ============================================================
const WELCOME_MENU: FlowTemplate = {
  slug: "welcome_menu",
  name: "Welcome menu",
  description:
    "Greet customers who type a keyword and route them to the right agent based on whether they're new or existing.",
  icon: "MessageSquare",
  trigger_type: "keyword",
  trigger_config: { keywords: ["support", "help", "hi"], match_type: "contains" },
  entry_node_id: "start",
  nodes: [
    {
      node_key: "start",
      node_type: "start",
      config: { next_node_key: "welcome" },
    },
    {
      node_key: "welcome",
      node_type: "send_buttons",
      config: {
        text: "Hi! 👋 Welcome to support. Are you an existing customer or new here?",
        footer_text: "Tap a button below to continue.",
        buttons: [
          {
            reply_id: "existing",
            title: "Existing customer",
            next_node_key: "existing_handoff",
          },
          {
            reply_id: "new",
            title: "New customer",
            next_node_key: "new_handoff",
          },
        ],
      } as SendButtonsNodeConfig,
    },
    {
      node_key: "existing_handoff",
      node_type: "handoff",
      config: {
        note: "Existing customer needs assistance — please check account history before replying.",
      } as HandoffNodeConfig,
    },
    {
      node_key: "new_handoff",
      node_type: "handoff",
      config: {
        note: "New customer — share pricing + onboarding link.",
      } as HandoffNodeConfig,
    },
  ],
};

// ============================================================
// 2. FAQ bot — list-message answers, fully automated
// ============================================================
const FAQ_BOT: FlowTemplate = {
  slug: "faq_bot",
  name: "FAQ bot",
  description:
    "Answer common questions automatically. Customer picks a topic from a list; the bot replies with the answer and ends.",
  icon: "HelpCircle",
  trigger_type: "keyword",
  trigger_config: {
    keywords: ["faq", "question", "info"],
    match_type: "contains",
  },
  entry_node_id: "start",
  nodes: [
    {
      node_key: "start",
      node_type: "start",
      config: { next_node_key: "topics" },
    },
    {
      node_key: "topics",
      node_type: "send_list",
      config: {
        text: "What can I help you with?",
        button_label: "View topics",
        sections: [
          {
            title: "Common questions",
            rows: [
              {
                reply_id: "hours",
                title: "Opening hours",
                next_node_key: "answer_hours",
              },
              {
                reply_id: "pricing",
                title: "Pricing",
                next_node_key: "answer_pricing",
              },
              {
                reply_id: "refunds",
                title: "Refund policy",
                next_node_key: "answer_refunds",
              },
            ],
          },
          {
            title: "Other",
            rows: [
              {
                reply_id: "human",
                title: "Talk to a human",
                next_node_key: "human_handoff",
              },
            ],
          },
        ],
      } as SendListNodeConfig,
    },
    {
      node_key: "answer_hours",
      node_type: "send_message",
      config: {
        text: "We're open Mon–Fri, 9am–6pm local time. Weekend support is limited to urgent issues.",
        next_node_key: "end",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "answer_pricing",
      node_type: "send_message",
      config: {
        text: "Our pricing starts at $9/mo. Visit https://example.com/pricing for the full breakdown.",
        next_node_key: "end",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "answer_refunds",
      node_type: "send_message",
      config: {
        text: "Refunds are honored within 30 days of purchase. Reply with your order number and we'll process it.",
        next_node_key: "end",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "human_handoff",
      node_type: "handoff",
      config: {
        note: "Customer asked to talk to a human from the FAQ bot.",
      } as HandoffNodeConfig,
    },
    {
      node_key: "end",
      node_type: "end",
      config: {},
    },
  ],
};

// ============================================================
// 3. Lead capture — collect_input chain, ends in a handoff
// ============================================================
const LEAD_CAPTURE: FlowTemplate = {
  slug: "lead_capture",
  name: "Lead capture",
  description:
    "Greet first-time inbounds, capture name + email + company, then hand off to sales with the answers in the note.",
  icon: "UserPlus",
  trigger_type: "first_inbound_message",
  trigger_config: {},
  entry_node_id: "start",
  nodes: [
    {
      node_key: "start",
      node_type: "start",
      config: { next_node_key: "intro" },
    },
    {
      node_key: "intro",
      node_type: "send_message",
      config: {
        text: "Welcome! 👋 I'll ask a few quick questions so we can get you to the right person.",
        next_node_key: "ask_name",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "ask_name",
      node_type: "collect_input",
      config: {
        prompt_text: "What's your name?",
        var_key: "name",
        next_node_key: "ask_email",
      } as CollectInputNodeConfig,
    },
    {
      node_key: "ask_email",
      node_type: "collect_input",
      config: {
        prompt_text: "Thanks {{vars.name}}! What's your work email?",
        var_key: "email",
        next_node_key: "ask_company",
      } as CollectInputNodeConfig,
    },
    {
      node_key: "ask_company",
      node_type: "collect_input",
      config: {
        prompt_text: "Almost done — what's your company name?",
        var_key: "company",
        next_node_key: "handoff",
      } as CollectInputNodeConfig,
    },
    {
      node_key: "handoff",
      node_type: "handoff",
      config: {
        note: "New lead — name={{vars.name}}, email={{vars.email}}, company={{vars.company}}.",
      } as HandoffNodeConfig,
    },
  ],
};

// ============================================================
// Registry
// ============================================================

const TEMPLATES: Record<string, FlowTemplate> = {
  welcome_menu: WELCOME_MENU,
  faq_bot: FAQ_BOT,
  lead_capture: LEAD_CAPTURE,
};

// ============================================================
// Language
//
// What a clone writes is what the customer reads, so it goes in the language
// of the application. English above is the original; a text without a
// translation stays in English.
// ============================================================

const TRANSLATIONS: Record<string, Record<string, string>> = {
  es: {
    "Welcome menu": "Menú de bienvenida",
    "Greet customers who type a keyword and route them to the right agent based on whether they're new or existing.":
      "Saluda a quien escribe una palabra clave y lo deriva a la persona correcta según sea cliente nuevo o actual.",
    support: "soporte",
    help: "ayuda",
    hi: "hola",
    "Hi! 👋 Welcome to support. Are you an existing customer or new here?":
      "¡Hola! 👋 Gracias por escribirnos. ¿Ya eres cliente o es tu primera vez?",
    "Tap a button below to continue.": "Toca un botón para continuar.",
    "Existing customer": "Ya soy cliente",
    "New customer": "Soy nuevo",
    "Existing customer needs assistance — please check account history before replying.":
      "Cliente actual que necesita ayuda: revisa su historial antes de responder.",
    "New customer — share pricing + onboarding link.":
      "Cliente nuevo: comparte los precios y cómo empezar.",
    "FAQ bot": "Preguntas frecuentes",
    "Answer common questions automatically. Customer picks a topic from a list; the bot replies with the answer and ends.":
      "Responde dudas comunes automáticamente. El cliente elige un tema de una lista, el bot responde y termina.",
    faq: "preguntas",
    question: "consulta",
    info: "información",
    "What can I help you with?": "¿En qué te puedo ayudar?",
    "View topics": "Ver temas",
    "Common questions": "Preguntas comunes",
    "Opening hours": "Horario de atención",
    Pricing: "Precios",
    "Refund policy": "Devoluciones",
    Other: "Otros",
    "Talk to a human": "Hablar con alguien",
    "We're open Mon–Fri, 9am–6pm local time. Weekend support is limited to urgent issues.":
      "Atendemos de lunes a viernes, de 9:00 a 18:00. Los fines de semana solo vemos casos urgentes.",
    "Our pricing starts at $9/mo. Visit https://example.com/pricing for the full breakdown.":
      "Nuestros precios empiezan en $9 al mes. Mira el detalle en https://example.com/pricing.",
    "Refunds are honored within 30 days of purchase. Reply with your order number and we'll process it.":
      "Aceptamos devoluciones hasta 30 días después de la compra. Respóndenos con tu número de pedido y la gestionamos.",
    "Customer asked to talk to a human from the FAQ bot.":
      "El cliente pidió hablar con una persona desde las preguntas frecuentes.",
    "Lead capture": "Captura de contactos",
    "Greet first-time inbounds, capture name + email + company, then hand off to sales with the answers in the note.":
      "Saluda a quien escribe por primera vez, pide nombre, correo y empresa, y pasa la conversación a ventas con las respuestas en la nota.",
    "Welcome! 👋 I'll ask a few quick questions so we can get you to the right person.":
      "¡Te damos la bienvenida! 👋 Te haré unas preguntas rápidas para pasarte con la persona adecuada.",
    "What's your name?": "¿Cómo te llamas?",
    "Thanks {{vars.name}}! What's your work email?": "¡Gracias, {{vars.name}}! ¿Cuál es tu correo de trabajo?",
    "Almost done — what's your company name?": "Ya casi terminamos. ¿Cómo se llama tu empresa?",
    "New lead — name={{vars.name}}, email={{vars.email}}, company={{vars.company}}.":
      "Contacto nuevo: nombre={{vars.name}}, correo={{vars.email}}, empresa={{vars.company}}.",
  },
  ko: {
    "Welcome menu": "환영 메뉴",
    "Greet customers who type a keyword and route them to the right agent based on whether they're new or existing.":
      "키워드를 입력한 고객을 맞이하고, 신규 고객인지 기존 고객인지에 따라 알맞은 담당자에게 연결합니다.",
    support: "지원",
    help: "도움",
    hi: "안녕",
    "Hi! 👋 Welcome to support. Are you an existing customer or new here?":
      "안녕하세요! 👋 문의해 주셔서 감사합니다. 기존 고객이신가요, 처음이신가요?",
    "Tap a button below to continue.": "계속하려면 아래 버튼을 누르세요.",
    "Existing customer": "기존 고객",
    "New customer": "신규 고객",
    "Existing customer needs assistance — please check account history before replying.":
      "기존 고객 문의입니다. 답변 전에 이력을 확인하세요.",
    "New customer — share pricing + onboarding link.": "신규 고객입니다. 가격과 시작 안내를 공유하세요.",
    "FAQ bot": "자주 묻는 질문",
    "Answer common questions automatically. Customer picks a topic from a list; the bot replies with the answer and ends.":
      "자주 묻는 질문에 자동으로 답합니다. 고객이 목록에서 주제를 고르면 봇이 답하고 종료합니다.",
    faq: "자주 묻는 질문",
    question: "질문",
    info: "정보",
    "What can I help you with?": "무엇을 도와드릴까요?",
    "View topics": "주제 보기",
    "Common questions": "자주 묻는 질문",
    "Opening hours": "영업시간",
    Pricing: "가격",
    "Refund policy": "환불 정책",
    Other: "기타",
    "Talk to a human": "상담원과 대화",
    "We're open Mon–Fri, 9am–6pm local time. Weekend support is limited to urgent issues.":
      "월요일부터 금요일까지 오전 9시~오후 6시에 운영합니다. 주말에는 긴급한 문의만 처리합니다.",
    "Our pricing starts at $9/mo. Visit https://example.com/pricing for the full breakdown.":
      "요금은 월 $9부터 시작합니다. 자세한 내용은 https://example.com/pricing 에서 확인하세요.",
    "Refunds are honored within 30 days of purchase. Reply with your order number and we'll process it.":
      "구매 후 30일 이내에 환불할 수 있습니다. 주문 번호를 보내 주시면 처리해 드리겠습니다.",
    "Customer asked to talk to a human from the FAQ bot.": "고객이 자주 묻는 질문에서 상담원 연결을 요청했습니다.",
    "Lead capture": "리드 수집",
    "Greet first-time inbounds, capture name + email + company, then hand off to sales with the answers in the note.":
      "처음 문의한 고객을 맞이하고 이름, 이메일, 회사를 받은 뒤 답변을 메모에 담아 영업팀에 넘깁니다.",
    "Welcome! 👋 I'll ask a few quick questions so we can get you to the right person.":
      "환영합니다! 👋 알맞은 담당자에게 연결해 드리기 위해 몇 가지만 여쭤볼게요.",
    "What's your name?": "성함이 어떻게 되시나요?",
    "Thanks {{vars.name}}! What's your work email?": "{{vars.name}}님, 감사합니다! 업무용 이메일 주소를 알려 주세요.",
    "Almost done — what's your company name?": "거의 끝났습니다. 회사 이름이 무엇인가요?",
    "New lead — name={{vars.name}}, email={{vars.email}}, company={{vars.company}}.":
      "새 리드: 이름={{vars.name}}, 이메일={{vars.email}}, 회사={{vars.company}}.",
  },
};

/** Fields of a template that someone reads; ids and keys are left alone. */
const READABLE = new Set([
  "name", "description", "keywords", "text", "header_text", "footer_text", "title",
  "button_label", "note", "prompt_text",
]);

function localize<T>(value: T, texts: Record<string, string>, readable = false): T {
  if (typeof value === "string") return (readable ? (texts[value] ?? value) : value) as T;
  if (Array.isArray(value)) return value.map((item) => localize(item, texts, readable)) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, localize(item, texts, READABLE.has(key))]),
  ) as T;
}

const appLocale = () => process.env.NEXT_PUBLIC_APP_LOCALE || "en";

export function getFlowTemplate(slug: string, locale = appLocale()): FlowTemplate | null {
  const template = TEMPLATES[slug];
  return template ? localize(template, TRANSLATIONS[locale] ?? {}) : null;
}

export function listFlowTemplates(locale = appLocale()): FlowTemplate[] {
  return Object.values(TEMPLATES).map((template) => localize(template, TRANSLATIONS[locale] ?? {}));
}
