// PROD-005, UX-006: el negocio del contacto, visto y movido desde el chat.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, renderEs } from '@/components/contacts/testing';
import { useContactDeal } from '@/hooks/use-contact-deal';
import type { Contact, Conversation } from '@/types';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('./contact-sidebar', () => ({
  ContactSidebar: ({ onDealSaved }: { onDealSaved?: () => void }) => <button onClick={onDealSaved}>negocio guardado</button>,
}));
const { MobileChatSheets } = await import('./mobile-chat-sheets');
const { MobileContactProfile } = await import('./mobile-contact-profile');

type Row = { id: string; title: string; pipeline_id: string; stage_id: string; status: string };
let deal: Row | null;
const stages = ['Nuevo', 'Cotizado', 'Ganado'].map((name, position) => ({ id: `s${position}`, pipeline_id: 'p', name, position }));
beforeEach(() => {
  deal = { id: 'd', title: 'Pedido de Ana', pipeline_id: 'p', stage_id: 's0', status: 'open' };
  mocks.client = fakeDb((call) => {
    if (call.table === 'pipeline_stages') return { data: stages };
    if (call.op === 'update') {
      Object.assign(deal!, call.payload);
      return { data: { id: 'd' } };
    }
    return { data: deal?.status === 'open' ? { ...deal, stage: stages.find(({ id }) => id === deal!.stage_id) } : null };
  }).client;
});

function Chat({ profile = false }: { profile?: boolean }) {
  const contactDeal = useContactDeal('ana', true);
  const [sheet, setSheet] = useState<'stage' | null>(null);
  return (
    <>
      <button onClick={() => setSheet('stage')}>abrir etapa</button>
      <MobileChatSheets
        sheet={sheet} onSheetChange={() => setSheet(null)} status="open" snoozed={false} owner={{ kind: 'none' }} profiles={[]}
        getPresence={() => 'offline'} aiAvailable={false} canWrite canViewContact canReadPipeline canMoveDeal contactDeal={contactDeal}
        onAssign={vi.fn()} onSnooze={vi.fn()} onStatusChange={vi.fn()} onViewContact={vi.fn()} refreshing={false}
      />
      {profile && (
        <MobileContactProfile
          open onOpenChange={vi.fn()} contact={{ id: 'ana', name: 'Ana', phone: '51' } as Contact} conversation={{ id: 'A', status: 'open' } as Conversation}
          ownerLabel="Yo" stageLabel={contactDeal.deal?.stage?.name ?? 'Sin etapa'} onDealSaved={contactDeal.reload}
        />
      )}
    </>
  );
}
const move = async (stage: string) => {
  await act(async () => fireEvent.click(screen.getByText('abrir etapa')));
  await act(async () => fireEvent.click(await screen.findByText(stage)));
};

it('un negocio creado en el perfil existe enseguida para el chat', async () => {
  const created = deal;
  deal = null;
  renderEs(<Chat profile />);
  expect(await screen.findByText('Sin etapa')).toBeVisible();
  deal = created;
  await act(async () => fireEvent.click(screen.getByText('negocio guardado')));
  expect(await screen.findByText('Nuevo')).toBeVisible();
});

it('llevarlo a la última etapa pregunta si se ganó, y ganado deja de estar abierto', async () => {
  renderEs(<Chat />);
  await act(async () => {});
  await move('Ganado');
  fireEvent.click(await screen.findByRole('button', { name: 'Marcar como ganado' }));
  await waitFor(() => expect(deal).toMatchObject({ stage_id: 's2', status: 'won' }));
  await act(async () => fireEvent.click(screen.getByText('abrir etapa')));
  expect(await screen.findByText(/no tiene un negocio abierto. Créalo en su perfil/)).toBeVisible();
});

it('una etapa intermedia no pregunta nada', async () => {
  renderEs(<Chat />);
  await act(async () => {});
  await move('Cotizado');
  await waitFor(() => expect(deal).toMatchObject({ stage_id: 's1', status: 'open' }));
  expect(screen.queryByRole('button', { name: 'Marcar como ganado' })).toBeNull();
});
