'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  ArrowUp,
  Bot,
  ContactRound,
  MessageSquareText,
  Radio,
  Smartphone,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useAssistant } from '@/aglabs/assistant/context';
import { useAssistantChat } from '@/aglabs/assistant/chat';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { createClient } from '@/lib/supabase/client';
import {
  browserTimeZone,
  loadOverview,
  type DashboardOverview,
} from '@/lib/dashboard/overview';
import { AssistantAvatar } from './assistant-avatar';
import { useOnboardingStatus } from './onboarding-gate';
import { TomSpeech } from './sales-briefing';

type OverviewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: DashboardOverview };

type Shortcut = {
  href: string;
  title: string;
  detail: string;
  icon: LucideIcon;
};

const number = new Intl.NumberFormat('pt-BR');

const MISSING_LABEL = {
  empresa: 'contar sobre a empresa',
  whatsapp: 'conectar o WhatsApp',
  ia: 'conectar a IA',
} as const;

export function AssistenteHome() {
  const { account, accountId, profile } = useAuth();
  const { profile: assistant } = useAssistant();
  const chat = useAssistantChat();
  const router = useRouter();
  const onboarding = useOnboardingStatus();
  const [request, setRequest] = useState('');
  const name = account?.name.trim() || profile?.full_name?.trim().split(/\s+/)[0];
  const missing = onboarding.progress.missing.map((step) => MISSING_LABEL[step]);
  const setup = onboarding.pending && missing.length
    ? { text: `Falta ${new Intl.ListFormat('pt-BR').format(missing)}.`, href: onboarding.progress.href }
    : null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!request.trim() || chat.busy) return;
    void chat.send(request);
    router.push('/assistente');
    setRequest('');
  };

  return (
    <div className="mx-auto max-w-3xl space-y-7 pb-8 sm:space-y-9">
      <section className="pt-24 sm:pt-20" aria-labelledby="home-greeting">
        <div className="relative flex items-center gap-3 sm:gap-4">
          <AssistantAvatar size={54} decorative />
          <h2
            id="home-greeting"
            className="text-foreground min-w-0 break-words text-2xl font-semibold tracking-tight sm:text-4xl"
          >
            {name ? `O que temos para hoje, ${name}?` : 'O que temos para hoje?'}
          </h2>
          <TomSpeech setup={setup} className="absolute bottom-full left-0 mb-3" />
        </div>

        <form
          onSubmit={submit}
          className="bg-card mt-5 rounded-2xl border p-3 focus-within:ring-2 focus-within:ring-primary/30 sm:mt-6 sm:p-4"
        >
          <textarea
            aria-label={`Pedido ao assistente ${assistant.name}`}
            value={request}
            onChange={(event) => setRequest(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
            }}
            rows={2}
            maxLength={4000}
            placeholder="Ex.: crie uma mensagem de boas-vindas"
            className="placeholder:text-muted-foreground w-full resize-none bg-transparent px-1 text-base outline-none"
          />
          <div className="flex justify-end">
            <Button type="submit" size="icon-lg" aria-label="Enviar pedido" disabled={!request.trim() || chat.busy}>
              <ArrowUp aria-hidden="true" />
            </Button>
          </div>
        </form>
      </section>

      <HomeActivity key={accountId} accountId={accountId} onboardingPending={onboarding.pending} />
    </div>
  );
}

function HomeActivity({ accountId, onboardingPending }: { accountId: string | null; onboardingPending: boolean }) {
  const canSend = useCan('send-messages');
  const canConnect = useCan('edit-settings');
  const [overview, setOverview] = useState<OverviewState>({
    status: 'loading',
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    let current = true;

    loadOverview(createClient(), 7, browserTimeZone())
      .then((data) => {
        if (current)
          setOverview(data ? { status: 'ready', data } : { status: 'error' });
      })
      .catch(() => {
        if (current) setOverview({ status: 'error' });
      });

    return () => {
      current = false;
    };
  }, [accountId, attempt]);

  const data = overview.status === 'ready' ? overview.data : null;
  const waiting = data?.attention.waiting ?? 0;
  const shortcuts: Shortcut[] = [
    {
      href: waiting > 0 ? '/inbox?filter=waiting' : '/inbox',
      title: 'Ver conversas',
      detail:
        waiting === 1
          ? '1 conversa aguarda resposta'
          : waiting > 1
            ? `${number.format(waiting)} conversas aguardam resposta`
            : 'Abra a caixa de entrada da equipe',
      icon: MessageSquareText,
    },
  ];

  if (!onboardingPending && data && !data.setup.whatsappConnected && canConnect) {
    shortcuts.unshift({
      href: '/settings?tab=whatsapp',
      title: 'Conectar WhatsApp',
      detail: 'Receba mensagens na caixa de entrada',
      icon: Smartphone,
    });
  } else if (
    data?.setup.whatsappConnected &&
    !data.setup.hasContacts &&
    canSend
  ) {
    shortcuts.push({
      href: '/contacts',
      title: 'Adicionar contatos',
      detail: 'Cadastre ou importe os contatos da empresa',
      icon: ContactRound,
    });
  }

  if (canSend) {
    shortcuts.push({
      href: '/flows',
      title: 'Criar um fluxo',
      detail: 'Monte um roteiro para o atendimento',
      icon: Workflow,
    });
  }

  if (canSend && data?.setup.whatsappConnected) {
    shortcuts.push({
      href: '/broadcasts/new',
      title: 'Criar campanha',
      detail: 'Prepare uma mensagem para vários contatos',
      icon: Radio,
    });
  }

  if (canConnect) {
    shortcuts.push({
      href: '/agente',
      title: 'Treinar o agente de atendimento',
      detail: 'Escolha como a IA responde no WhatsApp',
      icon: Bot,
    });
  }

  return (
    <>
      <section aria-labelledby="home-shortcuts">
        <h2 id="home-shortcuts" className="mb-3 text-base font-semibold">
          Próximas ações
        </h2>
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {shortcuts.map(({ href, title, detail, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                prefetch={false}
                className="group bg-card hover:border-primary/40 hover:bg-muted/30 focus-visible:outline-ring flex h-full items-center gap-3 rounded-xl border px-3.5 py-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="text-muted-foreground block text-sm">
                    {detail}
                  </span>
                </span>
                <ArrowRight
                  className="text-muted-foreground group-hover:text-primary size-4 shrink-0"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="border-t pt-5" aria-labelledby="home-indicators">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="home-indicators" className="text-base font-semibold">
            Últimos 7 dias
          </h2>
          <Link
            href="/dashboard?visao=geral"
            className="text-primary focus-visible:outline-ring inline-flex items-center gap-1.5 rounded-sm text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            Visão geral <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        {data ? (
          <dl className="bg-card grid grid-cols-1 divide-y overflow-hidden rounded-xl border min-[360px]:grid-cols-3 min-[360px]:divide-x min-[360px]:divide-y-0">
            <Metric
              label="Novas conversas"
              value={data.kpis.newConversations}
            />
            <Metric label="Conversas resolvidas" value={data.kpis.resolved} />
            <Metric label="Negócios ganhos" value={data.kpis.dealsWon} />
          </dl>
        ) : overview.status === 'error' ? (
          <div className="flex flex-wrap items-center gap-x-2 rounded-xl border px-3.5 py-2 text-sm">
            <p role="status" className="text-muted-foreground">
              Não foi possível carregar os indicadores.
            </p>
            <Button
              type="button"
              variant="link"
              onClick={() => {
                setOverview({ status: 'loading' });
                setAttempt((previous) => previous + 1);
              }}
            >
              Tentar de novo
            </Button>
          </div>
        ) : accountId ? (
          <p
            role="status"
            className="text-muted-foreground min-h-14 rounded-xl border px-3.5 py-4 text-sm"
          >
            Carregando indicadores…
          </p>
        ) : null}
      </section>
    </>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col-reverse gap-0.5 px-3.5 py-3 min-[360px]:min-h-20">
      <dt className="text-muted-foreground text-xs sm:text-sm">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">
        {number.format(value)}
      </dd>
    </div>
  );
}
