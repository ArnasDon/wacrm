# Arquitectura de WACRM

Cómo funciona la aplicación: piezas, recorridos de datos y dónde está cada cosa. Describe `main`, con las migraciones 001 a 088 (17 de diciembre de 2026).

## Qué es

CRM multiempresa para WhatsApp Business sobre Meta Cloud API: bandeja compartida, contactos, embudos, difusiones, automatizaciones, flujos visuales, respuesta automática con IA y base de conocimiento, resúmenes de chats, llamadas, atribución de anuncios, API pública, webhooks salientes, PWA con avisos y un servidor MCP independiente. Es un fork de [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) (MIT).

## Tecnología

| Capa | Uso |
|---|---|
| Aplicación | Next.js 16.4 (App Router, `src/proxy.ts`), React 19.2, TypeScript 6 |
| Interfaz | Tailwind 4, Base UI, shadcn, lucide, Recharts, React Flow, dnd-kit |
| Idiomas | `next-intl`, catálogos en `messages/`; idioma por despliegue con `NEXT_PUBLIC_APP_LOCALE` |
| Datos | Supabase: Postgres 17, Auth, PostgREST, Realtime y Storage. Sin ORM |
| Pruebas | Vitest (proyectos `unit`, `dom` y `db` contra una base real), Playwright (Chromium y WebKit) y suites SQL en `supabase/tests/` |
| Tipos de la base | `src/types/database.ts`, generado con `pnpm gen:types`; `src/types/index.ts` son las interfaces de la interfaz |
| Paquetes | pnpm en la aplicación; npm en `mcp-server/` |

## Vista general

```mermaid
flowchart LR
  B[Navegador o PWA] --> P[src/proxy.ts<br/>sesión y redirecciones]
  P --> UI[Páginas]
  P --> API[Rutas API]
  B -- "sesión + RLS" --> PR[PostgREST]
  B <-- websocket --> RT[Realtime]
  B --> ST[Storage]
  API --> PR
  API --> M[Meta Graph API]
  API --> IA[OpenAI o Anthropic]
  API --> PU[Avisos push]
  M -- "webhook firmado" --> API
  C[Programador externo] -- "x-cron-secret" --> API
  X[Integraciones y MCP] -- "clave API" --> API
  PR --> DB[(Postgres)]
  RT --> DB
```

Hay dos caminos a los datos. El navegador lee y escribe buena parte del CRM directamente en PostgREST, con la sesión de la persona y políticas RLS. Las rutas API atienden lo que necesita secretos, proveedores externos o varios pasos; lo que el navegador no debe escribir (identidad de la línea de WhatsApp, autoría de mensajes, automatizaciones) solo lo escribe el servidor.

## Empresas, roles y permisos

- `accounts` es la empresa. `profiles` une a cada persona con una empresa y un rol.
- Roles, de menor a mayor: `viewer`, `agent`, `supervisor`, `admin`, `owner` (`src/lib/auth/roles.ts`).
- Encima hay 21 permisos que cada empresa ajusta por rol (`src/lib/auth/permissions.ts`, migración 061).
- Las rutas declaran quién puede llamarlas con `withRoute` o `requireRole` (`src/lib/auth/guard.ts`, `account.ts`).
- La API pública usa claves por empresa con alcances (`src/lib/api-keys/`).
- Todo dato lleva `account_id`; `user_id` es solo el autor y puede faltar si esa cuenta se borró (migración 085). El cliente de servicio (`supabaseAdmin()`) salta RLS, así que filtra por empresa a mano.
- `src/lib/api/route-access/cases.ts` declara quién puede llamar a cada ruta; una prueba con sesiones reales la recorre y falla si falta una.
- Las acciones de las personas quedan en `audit_log` (`src/lib/audit/`), también las del servidor en su nombre.

## Recorridos

### Mensaje entrante

```mermaid
sequenceDiagram
  participant M as Meta
  participant W as Webhook
  participant P as webhook-processing
  participant D as Postgres
  participant E as Flujos, automatizaciones e IA
  M->>W: evento firmado
  W->>W: comprobar firma
  W->>D: escribir la entrega como recibo
  W-->>M: 200
  W->>P: continuar en after()
  P->>D: contacto, conversación y mensaje
  P->>E: flujo activo, automatizaciones, respuesta de IA
  E->>M: respuesta, si procede
  P->>D: avisos, resúmenes y webhooks salientes
```

Entrada en `src/app/api/whatsapp/webhook/`; lógica en `src/lib/whatsapp/webhook-processing.ts` y `webhook-processing-intake.ts`.

La entrega se guarda antes de responder `200`: si el proceso muere o la base no responde, se repite como un reintento de Meta y lo ya guardado no se toca. Si la empresa tiene la cola encendida, cada mensaje, grupo de estados y llamada es un trabajo propio (ver «Cola de trabajos»). Quien escribe sin mostrar su número se identifica por su id de usuario de WhatsApp (`wa_user_id`, migración 086).

### Mensaje saliente

La bandeja llama a `/api/whatsapp/send` y la API pública a `/api/v1/messages`. `src/lib/whatsapp/send-message.ts` resuelve conversación y credencial, llama a Meta y guarda el mensaje. Los estados de entrega vuelven por el webhook y nunca hacen retroceder un mensaje.

Cada envío puede llevar una clave de idempotencia (`Idempotency-Key`; en la bandeja, `idempotency_key`). `send_requests` (`send-message-request.ts`) la registra: repetir devuelve la primera respuesta sin enviar otra vez, y si Meta no confirma a tiempo el envío queda `unconfirmed` y no se repite sin que alguien compruebe el chat.

### Difusión

El asistente de `src/components/broadcasts/` elige audiencia y plantilla y crea la campaña con `POST /api/whatsapp/broadcast/campaigns`; `/api/v1/broadcasts` hace lo mismo desde la API pública. Las dos pasan por `src/lib/whatsapp/broadcast-core.ts`: la campaña y sus destinatarios se guardan y un trabajo (`campaign.send`) la envía desde el servidor, a un ritmo controlado y una campaña a la vez por empresa. La base comprueba pausa y baja antes de cada envío; si Meta bloquea la línea o la plantilla deja de valer, la campaña se pausa con su motivo, y se puede reanudar o cancelar. Un envío sin respuesta queda sin confirmar y no se repite. Las bajas (`broadcast_opt_outs`) se guardan también por teléfono y se registran al recibir palabras como «baja» o «stop».

### Llamada

El webhook de llamadas crea una sesión. `src/hooks/use-incoming-calls.ts` avisa a los agentes y `src/lib/calls/peer.ts` establece el audio por WebRTC. Detalle en [docs/testing/calls.md](../testing/calls.md).

### Cola de trabajos

`src/lib/jobs/` guarda trabajos durables en `background_jobs` (migración 078): reintentos con espera creciente, límites de concurrencia por tipo y por empresa, orden por clave y reservas que caducan si el proceso muere. La entrega es *al menos una vez*, así que un manejador que alcanza a un cliente comprueba antes qué está hecho. Los manejadores se registran en `src/lib/jobs/handlers.ts`: mensajes entrantes, estados y llamadas, envío de campañas, entrega de webhooks salientes, guardado diferido de mensajes y borrado de archivos de Storage. `account_job_settings.queue_enabled` enciende la cola por empresa; apagada, los entrantes se procesan como antes pero se escriben primero. Quien drena es `after()` al recibir y `GET /api/jobs/cron` como respaldo.

### Ciclo de los datos

Borrar el acceso de una persona no borra datos de la empresa: su autoría pasa a nula. Borrar un contacto o una conversación anota sus archivos para que el servidor los quite de Storage (si ningún otro registro los usa) y vacía lo que las cascadas no alcanzan (migración 085). `/api/export/full` entrega todos los datos de la empresa, o los de un contacto, en flujo. `docs/operations/retencion.md` fija los plazos de lo técnico.

## Dónde está cada cosa

| Función | Código |
|---|---|
| Bandeja | `src/components/inbox/`, `src/lib/inbox/` (almacén en memoria con páginas del servidor, un pulso cada 15 s, tiempo real con un canal por empresa y cola de lectura) |
| Contactos | `src/app/(dashboard)/contacts/`, `src/components/contacts/`, `src/lib/contacts/` |
| Embudos | `src/app/(dashboard)/pipelines/`, `src/components/pipelines/` |
| Automatizaciones | `src/lib/automations/`, `src/components/automations/` |
| Flujos visuales | `src/lib/flows/`, `src/components/flows/` |
| IA | `src/lib/ai/`: respuesta, contexto, conocimiento, adjuntos, resúmenes (automáticos y a petición, con «Generar notas») y memoria |
| Anuncios y atribución | `src/lib/ads/`, `src/lib/attribution/`, enlaces `/l/[slug]`; tarjeta del anuncio en el chat: `src/components/inbox/message-ad.tsx` |
| Llamadas | `src/lib/calls/`, `src/lib/whatsapp/call-webhook.ts` |
| API pública | `src/app/api/v1/`, [docs/public-api.md](../public-api.md) |
| Webhooks salientes | `src/lib/webhooks/` |
| Avisos y PWA | `src/lib/push/`, `src/components/pwa/`, `public/wacrm-sw.js` |
| Marca por empresa | `src/lib/branding/` |
| Cabeceras y caché | `next.config.ts` |
| Cola de trabajos | `src/lib/jobs/` |
| Operación y salud | `src/lib/observability/` (arranque, registro, alertas, latidos), `/api/health/*` |
| Auditoría | `src/lib/audit/`, tabla `audit_log` |
| Exportación | `src/lib/export/`, `/api/export/full` |
| Licencias | `scripts/licenses/`, `THIRD_PARTY_NOTICES.md`, `/more/licenses` |
| Base de datos | `supabase/migrations/` (001 a 088); tipos en `src/types/database.ts` |

## Tareas programadas

Las llama un programador externo con el encabezado `x-cron-secret`. La lista que la aplicación vigila está en `src/lib/observability/crons.ts`; el detalle, en [tareas-programadas.md](../operations/tareas-programadas.md).

| Ruta | Cadencia | Para qué |
|---|---|---|
| `GET /api/jobs/cron` | 1 minuto | Termina la cola tras un reinicio, reintentos y trabajos con fecha |
| `GET /api/automations/cron` | 1 minuto | Esperas y chats pospuestos |
| `POST /api/calls/cron` | 1 minuto | Reparto, llamadas perdidas y transcripciones |
| `GET /api/ai/summary/cron` | 1 minuto | Resúmenes y caducidad de memoria |
| `GET /api/flows/cron` | 5 minutos | Caducidad de flujos |
| `GET /api/ads/sync` | Diaria | Campañas y gasto de anuncios |
| `GET /api/maintenance/cron` | Diaria | Borra registros técnicos que pasaron su plazo |

El respaldo (`/api/backup/cron`) lo avisa el propio script al terminar bien.

## Operación

Al arrancar en producción el servidor se detiene si faltan la URL y las claves de Supabase o `ENCRYPTION_KEY` (o es una clave publicada como ejemplo); sin `META_APP_SECRET` o `AUTOMATION_CRON_SECRET` arranca y avisa (`src/lib/observability/env.ts`). Cada tarea programada deja un latido, y un vigilante avisa si una se detiene o falla varias veces. `/api/health/live` solo dice que el proceso responde; `/api/health/operations` da `503` cuando algo requiere atención y su detalle solo se entrega con el secreto. Las alertas van al webhook `OPS_ALERT_WEBHOOK_URL`. Ver [observabilidad](../operations/observabilidad.md) y [arranque y salud](../operations/arranque-y-salud.md).

## Desplegar

Coolify construye la aplicación desde `main`. El SQL se aplica aparte, a mano, con los archivos de [docs/deploy](../deploy/README.md), antes del código que lo necesita; el código anterior tiene que seguir funcionando con cada migración nueva.

## Convenciones

- Commits convencionales. Comentarios que explican el porqué.
- Cada ruta nueva declara su rol y se añade a `src/lib/api/route-access/cases.ts`; una prueba lo exige.
- Cada migración nueva es idempotente, actualiza los bundles y `check-applied.sql`, y se acompaña de `pnpm gen:types`.
- Se formatea lo que se cambia (`pnpm format:changed`), no el repositorio entero.
- Esta versión de Next.js cambia respecto de otras: consulta `AGENTS.md`.

## Relacionado

[Guía de desarrollo](../desarrollo.md) · [API pública](../public-api.md) · [MCP](../mcp.md) · [Permisos](../testing/workspace-permissions.md) · [IA y memoria](../testing/wacrm-ai-continuity-and-learning.md) · [Pruebas E2E](../testing-e2e.md) · [Pruebas con base real](../testing/db.md)
