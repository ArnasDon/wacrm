// Quién puede llamar a cada ruta y con qué. Una línea por verbo: la clave es la
// carpeta bajo `src/app/api` y el verbo. `route-access.db.test.ts` recorre el
// sistema de archivos y falla, diciendo qué añadir aquí, si encuentra uno sin declarar.
import type { WorkspacePermission } from '@/lib/auth/permissions';
import type { ApiScope } from '@/lib/api-keys/scopes';
import { CRONS } from '@/lib/observability/crons';
import {
  admin as service,
  must,
  type ProviderCall,
  type Role,
} from '@/test/db/harness';

import type { Resources } from './resources';

export interface Call {
  params?: Record<string, string>;
  /** Con la interrogación: `?contact=…`. */
  query?: string;
  body?: unknown;
}

/**
 * `own` es la empresa de quien llama. `other` es la dueña del recurso que la
 * ruta recibe por id: la propia en el caso normal y otra en el caso ajeno.
 */
export type BuildCall = (
  own: Resources,
  other: Resources
) => Call | Promise<Call>;

export type Access =
  /** Sesión. `role`: el más bajo que entra. `permission`: si se retira a ese rol, deja de entrar. */
  | { role: Role; permission?: WorkspacePermission }
  /** Clave de la API pública. `null`: vale cualquier clave. */
  | { scope: ApiScope | null }
  /** `x-cron-secret`. */
  | 'cron'
  /** Firma de Meta en un POST. */
  | 'signature'
  /** Sin credencial, a propósito: por qué y qué recibe un desconocido. */
  | { open: string; stranger: number };

export interface RouteCase {
  access: Access;
  /** Petición válida. Sin ella, la ruta no recibe nada. */
  call?: BuildCall;
  /** Respuesta a un recurso de otra empresa; 404 si no se indica. */
  foreign?: number;
  /** Otras formas de nombrar un recurso ajeno en la misma ruta. */
  alsoForeign?: Record<string, { call: BuildCall; status: number }>;
  /** Rol de quien llama en el caso propio y en el ajeno. Por defecto, el más bajo y el propietario. */
  as?: Role;
  /** El caso propio cambia la empresa: se prueba en una aparte. */
  disposable?: true;
  meta?: (call: ProviderCall) => Response | undefined;
}

const viewer = { role: 'viewer' } as const;
const agent = { role: 'agent' } as const;
const admin = { role: 'admin' } as const;
const owner = { role: 'owner' } as const;

const uuid = () => crypto.randomUUID();
const email = () => `t-route-${uuid()}@local.test`;
const password = 'synthetic-Pass-1!';
const phone = () => `+5197${String(Math.random()).slice(2, 9)}`;
const SDP = 'v=0\r\n';
const SCHEDULE = {
  weekdays: [1, 2, 3, 4, 5],
  work_start: '09:00',
  work_end: '18:00',
};
const TEMPLATE = {
  category: 'Utility',
  language: 'es',
  body_text: 'Tu pedido va en camino.',
};

/** Meta acepta la plantilla y no tiene otras. */
const catalogue = () =>
  Response.json({ success: true, id: uuid(), status: 'PENDING', data: [] });

/** `{ params: { id } }` con el recurso que devuelve `pick`. */
const byId =
  (
    pick: (r: Resources) => Promise<string>,
    rest: Omit<Call, 'params'> = {},
    param = 'id'
  ): BuildCall =>
  async (_own, other) => ({ params: { [param]: await pick(other) }, ...rest });

/** Con tareas sin correr, como en esta base, el estado es 503. Las dos rutas comparten lectura. */
const cronsJustRan: BuildCall = async () => {
  const now = new Date().toISOString();
  const beats = CRONS.map(({ name }) => ({
    name,
    last_run_at: now,
    last_ok_at: now,
    consecutive_failures: 0,
    oldest_pending_at: null,
  }));
  await must(service.from('cron_heartbeats').upsert(beats).select('name'));
  return {};
};

/** Llamada de `other` que atendía quien llama: cambiar de empresa no la conserva. */
const claimedBy = async (
  own: Resources,
  other: Resources,
  fields: Record<string, unknown> = {}
) =>
  (await other.claimedCall({ answered_by: own.userId('agent'), ...fields })).id;

const tagging: Pick<RouteCase, 'access' | 'call' | 'alsoForeign'> = {
  access: agent,
  call: async (own, other) => ({
    params: { id: await other.contact() },
    body: { tag_id: await own.tag() },
  }),
  alsoForeign: {
    'una etiqueta ajena': {
      call: async (own, other) => ({
        params: { id: await own.contact() },
        body: { tag_id: await other.tag() },
      }),
      status: 404,
    },
  },
};

export const ROUTES: Record<string, RouteCase> = {
  // --- Cuenta
  'account#GET': { access: viewer },
  'account#PATCH': {
    access: admin,
    call: () => ({ body: { name: 'Empresa' } }),
  },
  'account/api-keys#GET': { access: viewer },
  'account/api-keys#POST': {
    access: owner,
    call: () => ({ body: { name: 'clave', scopes: ['contacts:read'] } }),
  },
  'account/api-keys/[id]#DELETE': {
    access: owner,
    call: byId((r) => r.apiKey()),
  },
  'account/appearance#PUT': {
    access: owner,
    call: () => ({ body: { mode: 'dark' } }),
  },
  'account/brand#PUT': {
    access: owner,
    call: () => ({ body: { name: 'Marca' } }),
  },
  'account/invitations#GET': { access: owner },
  'account/invitations#POST': {
    access: owner,
    call: () => ({ body: { role: 'agent' } }),
  },
  'account/invitations/[id]#DELETE': {
    access: owner,
    call: byId(async (r) => (await r.invitation()).id),
  },
  'account/members#GET': {
    access: { role: 'viewer', permission: 'members.read' },
  },
  'account/members#POST': {
    access: owner,
    call: () => ({
      body: { email: email(), password, role: 'agent', fullName: 'Persona' },
    }),
  },
  'account/members/[userId]#PATCH': {
    access: owner,
    call: byId(
      async (r) => r.userId('viewer'),
      { body: { role: 'agent' } },
      'userId'
    ),
    foreign: 403,
    disposable: true,
  },
  'account/members/[userId]#DELETE': {
    access: owner,
    call: byId(async (r) => r.userId('viewer'), {}, 'userId'),
    foreign: 403,
    disposable: true,
  },
  'account/permissions#GET': { access: viewer },
  'account/permissions#PATCH': {
    access: admin,
    call: () => ({
      body: { role: 'viewer', permission: 'reports.read', allowed: null },
    }),
  },
  'account/timezone#PUT': {
    access: admin,
    call: () => ({ body: { timezone: 'America/Lima' } }),
  },
  'account/transfer-ownership#POST': {
    access: owner,
    call: (_own, other) => ({
      body: { newOwnerUserId: other.userId('admin') },
    }),
    foreign: 403,
    disposable: true,
  },

  // --- Anuncios
  'ads/accounts#GET': { access: viewer },
  'ads/accounts#POST': {
    access: owner,
    call: () => ({ body: { platform: 'google' } }),
  },
  'ads/accounts/[id]#DELETE': {
    access: owner,
    call: byId((r) => r.adAccount()),
  },
  'ads/campaigns/manual#POST': {
    access: admin,
    call: () => ({
      body: { platform: 'google', name: 'Campaña', currency: 'PEN', spend: 10 },
    }),
  },
  'ads/campaigns/[id]/spend#GET': {
    access: admin,
    call: byId((r) => r.adCampaign()),
  },
  'ads/campaigns/[id]/spend#PATCH': {
    access: admin,
    call: byId((r) => r.adCampaign(), {
      body: { spend: 5, date: '2026-01-02' },
    }),
  },
  'ads/campaigns/[id]/spend#DELETE': {
    access: admin,
    call: byId((r) => r.adCampaign(), { body: { date: '2026-01-02' } }),
  },
  'ads/sync#POST': { access: owner },
  'ads/sync#GET': { access: 'cron' },

  // --- IA
  'ai/autoreply/[conversationId]#POST': {
    access: agent,
    call: byId(
      (r) => r.conversation(),
      { body: { paused: true } },
      'conversationId'
    ),
  },
  'ai/config#GET': { access: viewer },
  'ai/config#POST': {
    access: admin,
    call: async (own, other) => {
      await own.aiConfig();
      return {
        body: {
          provider: 'openai',
          model: 'm',
          handoff_agent_id: other.userId('agent'),
        },
      };
    },
    foreign: 400,
  },
  'ai/config#DELETE': { access: owner },
  'ai/draft#POST': {
    access: agent,
    call: async (own, other) => {
      await own.aiConfig();
      return { body: { conversation_id: await other.conversation() } };
    },
  },
  'ai/knowledge#GET': { access: viewer },
  'ai/knowledge#POST': {
    access: admin,
    call: () => ({ body: { title: 'Horario', content: 'De 9 a 18.' } }),
  },
  'ai/knowledge/reindex#POST': { access: admin },
  'ai/knowledge/[id]#GET': { access: viewer, call: byId((r) => r.document()) },
  'ai/knowledge/[id]#PATCH': {
    access: admin,
    call: byId((r) => r.document(), { body: { title: 'Otro' } }),
  },
  // Borrar lo que no existe se responde igual que borrarlo.
  'ai/knowledge/[id]#DELETE': {
    access: admin,
    call: byId((r) => r.document()),
    foreign: 200,
  },
  'ai/learning#GET': { access: admin },
  'ai/learning#POST': {
    access: agent,
    call: async (_own, other) => ({
      body: {
        conversationId: await other.conversation(),
        title: 'Envíos',
        content: 'Se envía a todo el país.',
      },
    }),
  },
  'ai/learning#PATCH': {
    access: admin,
    call: async (_own, other) => ({
      body: { id: await other.proposal(), action: 'reject' },
    }),
  },
  'ai/memory/[contactId]#GET': {
    access: { role: 'viewer', permission: 'contacts.read' },
    call: byId((r) => r.contact(), {}, 'contactId'),
  },
  'ai/memory/[contactId]#PUT': {
    access: agent,
    call: byId(
      (r) => r.contact(),
      { body: { kind: 'product', value: 'Zapatillas' } },
      'contactId'
    ),
  },
  'ai/playground#POST': {
    access: admin,
    call: async (own) => {
      await own.aiConfig();
      return { body: { messages: [{ role: 'user', content: 'Hola' }] } };
    },
  },
  'ai/status#GET': {
    access: { role: 'viewer', permission: 'conversations.read' },
    call: async (_own, other) => ({
      query: `?conversation=${await other.conversation()}`,
    }),
  },
  'ai/summary/cron#GET': { access: 'cron' },
  'ai/summary/run#GET': { access: admin },
  'ai/summary/run#POST': {
    access: admin,
    call: async (own) => {
      await own.aiConfig();
      return { body: { days: 30 } };
    },
  },
  'ai/summary/run#DELETE': { access: admin },
  // Sin clave en la petición usa la guardada: tiene que ser la de su empresa.
  'ai/test#POST': {
    access: owner,
    call: async (own) => {
      await own.aiConfig();
      return { body: { provider: 'openai', model: 'm' } };
    },
  },
  'ai/usage#GET': { access: admin },

  // --- Automatizaciones y flujos
  'automations#GET': { access: viewer },
  'automations#POST': {
    access: agent,
    call: () => ({
      body: {
        name: 'Nueva',
        trigger_type: 'new_message_received',
        trigger_config: {},
      },
    }),
  },
  'automations/[id]#GET': { access: viewer, call: byId((r) => r.automation()) },
  'automations/[id]#PATCH': {
    access: agent,
    call: byId((r) => r.automation(), { body: { name: 'Otra' } }),
  },
  'automations/[id]#DELETE': {
    access: agent,
    call: byId((r) => r.automation()),
  },
  'automations/[id]/duplicate#POST': {
    access: agent,
    call: byId((r) => r.automation()),
  },
  'automations/cron#GET': { access: 'cron' },
  'backup/cron#GET': { access: 'cron' },
  'jobs/cron#GET': { access: 'cron' },
  'maintenance/cron#GET': { access: 'cron' },
  'health#GET': {
    access: { open: 'Comprobación de salud: solo un estado', stranger: 200 },
    call: cronsJustRan,
  },
  'health/live#GET': {
    access: { open: 'Comprobación de salud: solo un estado', stranger: 200 },
  },
  'health/operations#GET': {
    access: { open: 'Comprobación de salud: solo un estado', stranger: 200 },
    call: cronsJustRan,
  },
  'health/client-error#POST': {
    access: {
      open: 'Un error del navegador puede ocurrir sin sesión',
      stranger: 204,
    },
  },
  'health/notices#GET': { access: owner },
  'automations/engine#POST': {
    access: agent,
    call: async (own, other) => {
      const chat = await other.chat();
      await own.automation({
        trigger_type: 'new_contact_created',
        is_active: true,
      });
      return {
        body: {
          trigger_type: 'new_contact_created',
          contact_id: chat.contactId,
          context: { conversation_id: chat.conversationId },
        },
      };
    },
    alsoForeign: {
      // No dice si el contacto existe: no hace nada.
      'solo el contacto': {
        call: async (own, other) => {
          await own.automation({
            trigger_type: 'new_contact_created',
            is_active: true,
          });
          return {
            body: {
              trigger_type: 'new_contact_created',
              contact_id: await other.contact(),
            },
          };
        },
        status: 200,
      },
    },
  },
  'flows#GET': { access: viewer },
  'flows#POST': { access: admin, call: () => ({ body: { name: 'Nuevo' } }) },
  'flows/[id]#GET': { access: viewer, call: byId((r) => r.flow()) },
  'flows/[id]#PUT': {
    access: admin,
    call: byId((r) => r.flow(), { body: { name: 'Otro', nodes: [] } }),
  },
  'flows/[id]#DELETE': { access: admin, call: byId((r) => r.flow()) },
  'flows/[id]/activate#POST': {
    access: admin,
    call: byId((r) => r.flow(), { body: { status: 'archived' } }),
  },
  'flows/[id]/runs#GET': { access: admin, call: byId((r) => r.flow()) },
  'flows/cron#GET': { access: 'cron' },
  'flows/templates#GET': { access: admin },

  // --- Llamadas
  'calls/[id]#GET': {
    access: viewer,
    as: 'supervisor',
    call: byId(async (r) => (await r.call()).id),
  },
  'calls/[id]/answer#POST': {
    access: agent,
    as: 'agent',
    call: async (own, other) => ({
      params: { id: await claimedBy(own, other) },
      body: { userSdp: SDP },
    }),
    foreign: 409,
  },
  'calls/[id]/claim#POST': {
    access: agent,
    as: 'agent',
    call: async (own, other) => ({
      params: {
        id: (await other.call({ ring_user_ids: [own.userId('agent')] })).id,
      },
      body: {},
    }),
    foreign: 409,
  },
  'calls/[id]/connected#POST': {
    access: agent,
    as: 'agent',
    call: async (own, other) => ({
      params: {
        id: await claimedBy(own, other, {
          pre_accepted_at: new Date().toISOString(),
          answer_sdp: SDP,
        }),
      },
    }),
    foreign: 409,
  },
  'calls/[id]/hangup#POST': {
    access: agent,
    as: 'agent',
    call: async (own, other) => ({
      params: { id: await claimedBy(own, other) },
      body: {},
    }),
    foreign: 409,
  },
  'calls/availability#GET': { access: agent },
  'calls/availability#PATCH': {
    access: agent,
    call: () => ({ body: { mode: 'automatic' } }),
  },
  'calls/consent#GET': {
    access: agent,
    call: async (_own, other) => ({
      query: `?contact=${(await other.transcript()).contactId}`,
    }),
    // Igual que un contacto propio sin autorización.
    foreign: 200,
  },
  'calls/consent#POST': {
    access: agent,
    call: async (_own, other) => ({
      body: {
        contactId: await other.contact(),
        granted: true,
        source: 'chat',
        reference: '1',
        purpose: 'calidad',
      },
    }),
  },
  'calls/cron#POST': { access: 'cron' },
  'calls/ice#GET': { access: agent },
  'calls/outbound#POST': {
    access: agent,
    call: async (own, other) => {
      await own.callSettings();
      return {
        body: {
          conversationId: await other.conversation(),
          action: 'request_permission',
        },
      };
    },
  },
  'calls/settings#GET': { access: agent },
  'calls/settings#PUT': {
    access: admin,
    call: () => ({
      body: {
        ...SCHEDULE,
        timezone: 'America/Lima',
        priority_seconds: 5,
        callback_minutes: 30,
        distribution_enabled: false,
        outbound_enabled: true,
        transcription_enabled: false,
      },
    }),
  },
  'calls/transcript#DELETE': {
    access: owner,
    call: async (_own, other) => ({
      query: `?id=${(await other.transcript()).id}`,
    }),
  },

  // --- Contactos y conversaciones
  'contacts/[id]/tags#POST': tagging,
  'contacts/[id]/tags#DELETE': tagging,
  'contacts/export#GET': { access: owner },
  'conversations/[id]#DELETE': {
    access: owner,
    call: byId((r) => r.conversation()),
  },
  'conversations/[id]/assignment#PATCH': {
    access: agent,
    call: async (own, other) => ({
      params: { id: await other.conversation() },
      body: { assignedAgentId: own.userId('agent') },
    }),
    alsoForeign: {
      'una persona ajena': {
        call: async (own, other) => ({
          params: { id: await own.conversation() },
          body: { assignedAgentId: other.userId('agent') },
        }),
        status: 404,
      },
    },
  },
  'export/transcripts#GET': {
    access: owner,
    foreign: 200,
    call: async (_own, other) => ({
      query: `?conversation=${(await other.transcript()).conversationId}`,
    }),
  },
  'export/full#GET': { access: owner },
  'quick-replies#GET': { access: viewer },
  'quick-replies#POST': {
    access: agent,
    call: () => ({ body: { title: 'Hola', content_text: 'Hola' } }),
  },
  // Cambiar o borrar lo que no existe se responde igual que hacerlo.
  'quick-replies/[id]#PATCH': {
    access: agent,
    call: byId((r) => r.quickReply(), { body: { title: 'Otro' } }),
    foreign: 200,
  },
  'quick-replies/[id]#DELETE': {
    access: agent,
    call: byId((r) => r.quickReply()),
    foreign: 200,
  },
  'tracked-links#GET': { access: viewer },
  'tracked-links#POST': {
    access: admin,
    call: async (_own, other) => ({
      body: {
        name: 'Enlace',
        source: 'web',
        whatsappNumber: '51987000000',
        campaignId: await other.adCampaign(),
      },
    }),
  },
  'tracked-links/[id]#DELETE': {
    access: admin,
    call: byId((r) => r.trackedLink()),
  },

  // --- Invitaciones: el token es la credencial
  'invitations/[token]/peek#GET': {
    access: {
      open: 'Quien abre la invitación todavía no tiene cuenta',
      stranger: 200,
    },
    call: () => ({ params: { token: uuid() } }),
  },
  'invitations/[token]/claim#POST': {
    access: {
      open: 'Quien acepta la invitación todavía no tiene cuenta',
      stranger: 403,
    },
    call: () => ({
      params: { token: uuid() },
      body: { email: email(), password },
    }),
  },
  'invitations/[token]/redeem#POST': {
    access: {
      open: 'La invitación decide la empresa; sin sesión no se canjea',
      stranger: 401,
    },
    call: () => ({ params: { token: uuid() } }),
  },

  // --- Aplicación instalable y avisos
  'push#GET': { access: viewer },
  'push#PUT': {
    access: viewer,
    call: async (own, other) => ({
      body: {
        endpoint:
          own === other
            ? `https://fcm.googleapis.com/fcm/send/${uuid()}`
            : await other.pushEndpoint(),
        keys: {
          p256dh: Buffer.concat([
            Buffer.from([4]),
            Buffer.alloc(64, 1),
          ]).toString('base64url'),
          auth: Buffer.alloc(16, 1).toString('base64url'),
        },
      },
    }),
    foreign: 409,
  },
  'push#DELETE': {
    access: viewer,
    call: async (_own, other) => ({
      body: { endpoint: await other.pushEndpoint() },
    }),
    foreign: 204,
  },
  'pwa/manifest#GET': {
    access: {
      open: 'El navegador lo pide al instalar, también sin sesión',
      stranger: 200,
    },
  },
  'pwa/icon/[size]#GET': {
    access: {
      open: 'El navegador lo pide al instalar, también sin sesión',
      stranger: 200,
    },
    call: () => ({ params: { size: '192' } }),
  },

  // --- WhatsApp
  'whatsapp/broadcast#POST': {
    access: admin,
    call: () => ({
      body: {
        recipients: [{ phone: phone() }],
        template_name: 'promo',
        template_language: 'es',
      },
    }),
  },
  'whatsapp/broadcast/campaigns#POST': {
    access: admin,
    call: () => ({
      body: {
        name: 'Julio',
        template_name: 'promo',
        audience: { type: 'all' },
      },
    }),
  },
  'whatsapp/broadcast/campaigns/[id]#PATCH': {
    access: admin,
    call: byId((r) => r.sendingBroadcast(), { body: { action: 'cancel' } }),
  },
  'whatsapp/broadcast/campaigns/[id]#POST': {
    access: viewer,
    call: byId((r) => r.broadcast()),
  },
  'whatsapp/broadcast/opt-outs#GET': { access: viewer },
  'whatsapp/broadcast/opt-outs#PUT': {
    access: admin,
    call: () => ({ body: { keywords: ['baja'] } }),
  },
  'whatsapp/broadcast/opt-outs#POST': {
    access: { role: 'agent', permission: 'contacts.write' },
    call: async (_own, other) => ({
      body: { contact_id: await other.contact(), opted_out: true },
    }),
  },
  'whatsapp/config#GET': { access: viewer },
  'whatsapp/config#POST': {
    access: owner,
    call: (_own, other) => ({
      body: { access_token: 'sintético', phone_number_id: other.company.line },
    }),
    foreign: 409,
    disposable: true,
  },
  'whatsapp/config#DELETE': { access: owner, disposable: true },
  'whatsapp/config/verify-registration#GET': { access: owner },
  'whatsapp/media/[mediaId]#GET': {
    access: { role: 'viewer', permission: 'conversations.read' },
    call: byId((r) => r.media(), {}, 'mediaId'),
    meta: () =>
      Response.json({
        url: 'https://graph.facebook.com/archivo',
        mime_type: 'image/png',
      }),
  },
  'whatsapp/media/[mediaId]#HEAD': {
    access: { role: 'viewer', permission: 'conversations.read' },
    call: byId((r) => r.media(), {}, 'mediaId'),
    meta: () =>
      Response.json({
        url: 'https://graph.facebook.com/archivo',
        mime_type: 'image/png',
      }),
  },
  'whatsapp/meta-app#GET': { access: owner },
  'whatsapp/meta-app#PUT': {
    access: owner,
    call: () => ({ body: { meta_app_id: '123' } }),
  },
  'whatsapp/meta-app#DELETE': { access: owner },
  'whatsapp/react#POST': {
    access: agent,
    call: async (_own, other) => ({
      body: { message_id: await other.message(), emoji: '👍' },
    }),
  },
  'whatsapp/send#POST': {
    access: agent,
    call: async (_own, other) => ({
      body: {
        conversation_id: await other.conversation(),
        message_type: 'text',
        content_text: 'Hola',
      },
    }),
    alsoForeign: {
      'un contacto ajeno': {
        call: async (_own, other) => ({
          body: {
            contact_id: await other.contact(),
            message_type: 'text',
            content_text: 'Hola',
          },
        }),
        status: 404,
      },
      'una respuesta a un mensaje ajeno': {
        call: async (own, other) => ({
          body: {
            conversation_id: await own.conversation(),
            message_type: 'text',
            content_text: 'Hola',
            reply_to_message_id: await other.message(),
          },
        }),
        status: 400,
      },
    },
  },
  'whatsapp/templates/submit#POST': {
    access: admin,
    call: () => ({
      body: { ...TEMPLATE, name: `t_${uuid().replaceAll('-', '_')}` },
    }),
    meta: catalogue,
  },
  'whatsapp/templates/sync#POST': { access: admin, meta: catalogue },
  'whatsapp/templates/[id]#PATCH': {
    access: admin,
    call: byId((r) => r.template(), { body: { ...TEMPLATE, name: 't' } }),
    meta: catalogue,
  },
  'whatsapp/templates/[id]#DELETE': {
    access: admin,
    call: byId((r) => r.template()),
    meta: catalogue,
  },
  'whatsapp/webhook#GET': {
    access: {
      open: 'Meta verifica la dirección con un texto acordado',
      stranger: 403,
    },
    call: () => ({
      query: '?hub.mode=subscribe&hub.challenge=1&hub.verify_token=otro',
    }),
  },
  'whatsapp/webhook#POST': {
    access: 'signature',
    call: () => ({ body: { entry: [] } }),
  },
  'whatsapp/webhook/[token]#GET': {
    access: {
      open: 'Meta verifica la dirección con un texto acordado',
      stranger: 403,
    },
    call: (own) => ({
      params: { token: `t-${own.company.line}` },
      query: '?hub.mode=subscribe&hub.challenge=1&hub.verify_token=otro',
    }),
  },
  'whatsapp/webhook/[token]#POST': {
    access: 'signature',
    call: (own) => ({
      params: { token: `t-${own.company.line}` },
      body: { entry: [] },
    }),
  },

  // --- API pública
  'v1/me#GET': { access: { scope: null } },
  'v1/messages#POST': {
    access: { scope: 'messages:send' },
    call: () => ({ body: { to: phone(), text: 'Hola' } }),
    alsoForeign: {
      'una respuesta a un mensaje ajeno': {
        call: async (_own, other) => ({
          body: {
            to: phone(),
            text: 'Hola',
            reply_to_message_id: await other.message(),
          },
        }),
        status: 400,
      },
    },
  },
  'v1/contacts#GET': { access: { scope: 'contacts:read' } },
  'v1/contacts#POST': {
    access: { scope: 'contacts:write' },
    call: () => ({ body: { phone: phone(), name: 'Ana' } }),
  },
  'v1/contacts/[id]#GET': {
    access: { scope: 'contacts:read' },
    call: byId((r) => r.contact()),
  },
  'v1/contacts/[id]#PATCH': {
    access: { scope: 'contacts:write' },
    call: byId((r) => r.contact(), { body: { name: 'Ana', tags: ['vip'] } }),
  },
  'v1/conversations#GET': {
    access: { scope: 'conversations:read' },
    alsoForeign: {
      'el filtro por un contacto ajeno': {
        call: async (_own, other) => ({
          query: `?contact_id=${await other.contact()}`,
        }),
        status: 200,
      },
    },
  },
  'v1/conversations/[id]#GET': {
    access: { scope: 'conversations:read' },
    call: byId((r) => r.conversation()),
  },
  'v1/conversations/[id]/messages#GET': {
    access: { scope: 'messages:read' },
    call: byId((r) => r.conversation()),
  },
  'v1/broadcasts#POST': {
    access: { scope: 'broadcasts:send' },
    call: () => ({
      body: { template_name: 'promo', recipients: [{ to: phone() }] },
    }),
  },
  'v1/broadcasts/[id]#GET': {
    access: { scope: 'broadcasts:read' },
    call: byId((r) => r.broadcast()),
  },
  'v1/webhooks#GET': { access: { scope: 'webhooks:manage' } },
  'v1/webhooks#POST': {
    access: { scope: 'webhooks:manage' },
    call: () => ({
      body: { url: 'https://example.com/aviso', events: ['message.received'] },
    }),
  },
  'v1/webhooks/[id]#GET': {
    access: { scope: 'webhooks:manage' },
    call: byId((r) => r.webhook()),
  },
  'v1/webhooks/[id]#PATCH': {
    access: { scope: 'webhooks:manage' },
    call: byId((r) => r.webhook(), { body: { is_active: false } }),
  },
  'v1/webhooks/[id]#DELETE': {
    access: { scope: 'webhooks:manage' },
    call: byId((r) => r.webhook()),
  },
};

/**
 * Casos que hoy no se cumplen, con su clave «ruta#VERBO · caso». La prueba
 * comprueba que siguen fallando: al arreglar uno, pide borrar su línea.
 */
export const KNOWN_ISSUES: Record<string, string> = {};
