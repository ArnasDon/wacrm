# WACRM

CRM multiempresa para WhatsApp Business sobre la API oficial de Meta: bandeja compartida,
contactos, embudos de venta, difusiones, automatizaciones, flujos visuales, respuesta con IA,
llamadas, atribución de anuncios, API pública y un servidor MCP.

[![Licencia: MIT](https://img.shields.io/badge/Licencia-MIT-violet.svg)](./LICENSE)

## Qué incluye

- **Bandeja compartida** con asignación, estados, notas y tiempo real.
- **Contactos** con etiquetas, campos propios, importación CSV y bajas de campañas.
- **Embudos** tipo kanban con negocios ligados a conversaciones.
- **Difusiones** con plantillas aprobadas por Meta, ritmo controlado y seguimiento de entrega.
- **Automatizaciones y flujos** sin código, con esperas, condiciones y webhooks.
- **IA** con tu propia clave (OpenAI o Anthropic): borradores, respuesta automática con traspaso a
  una persona, base de conocimiento y resúmenes.
- **Llamadas** de WhatsApp en el navegador.
- **Equipos**: varias personas por empresa, cinco roles y permisos ajustables.
- **API pública** (`/api/v1`) con claves revocables, webhooks salientes y un
  [servidor MCP](./mcp-server) para asistentes de IA.

## Arrancar en local

Necesitas Node 24, pnpm, Docker y la CLI de Supabase.

```bash
corepack enable && pnpm install --frozen-lockfile
pnpm dev:setup      # Supabase local, .env.local y un usuario de desarrollo
pnpm dev            # http://localhost:3000
```

`pnpm dev:mock` hace lo mismo sin que salga ningún mensaje a Meta ni a la IA. La guía completa,
con pruebas, migraciones y formato, está en [docs/desarrollo.md](./docs/desarrollo.md).

## Documentación

| | |
|---|---|
| [Guía de desarrollo](./docs/desarrollo.md) | De un clon a iniciar sesión; pruebas; convenciones |
| [Arquitectura](./docs/architecture/README.md) | Piezas, recorridos de datos y dónde está cada cosa |
| [Despliegue](./docs/deploy/README.md) | Migraciones SQL, Coolify y orden de despliegue |
| [Operación](./docs/operations/arranque-y-salud.md) | Arranque, tareas programadas, respaldo y observabilidad |
| [API pública](./docs/public-api.md) · [MCP](./docs/mcp.md) | Integraciones |
| [Seguridad](./.github/SECURITY.md) | Cómo informar de una vulnerabilidad |

## Pila

Next.js 16 (App Router) y React 19 con TypeScript, Tailwind 4, Supabase (Postgres, Auth, Storage y
Realtime con RLS) y la API de WhatsApp Cloud de Meta. Pruebas con Vitest y Playwright.

## Origen y licencia

Este proyecto parte de [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm), de Arnas Donauskas,
publicado con licencia MIT, y desde entonces evoluciona por separado. Se conservan la
[licencia](./LICENSE) y su aviso de autoría, y los avisos de lo que se distribuye con la aplicación
están en [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). Gracias al autor original por el punto de partida.
Los avisos de seguridad del original se revisan cada semana
([registro](./docs/security/upstream-advisories.md)).

Se distribuye bajo la licencia [MIT](./LICENSE).
