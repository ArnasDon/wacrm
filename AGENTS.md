<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# WACRM: cómo trabajar aquí

CRM multiempresa para WhatsApp. Visión general en `docs/architecture/README.md`; entorno y comandos en
`docs/desarrollo.md`. El repositorio es **público**.

## Comandos

| Qué | Comando |
|---|---|
| Preparar el entorno local | `pnpm dev:setup`, luego `pnpm dev` (o `pnpm dev:mock`, sin tráfico externo) |
| Tipos y lint | `pnpm typecheck`, `pnpm lint` |
| Pruebas sin base | `pnpm test:unit` |
| Pruebas con base real | `pnpm test:db` (necesita Supabase local; `docs/testing/db.md`) |
| Navegador | `pnpm test:e2e` (cierra antes `pnpm dev`; no lo lances sin que te lo pidan) |
| Formato | `pnpm format:changed`: solo lo que cambias; no uses `pnpm format` |
| Tras una migración | `scripts/deploy/bundle-migrations.sh` y `pnpm gen:types` |
| Tras cambiar dependencias | `pnpm licenses` |

Usa pnpm: `npm install` se rechaza.

## Reglas que no se saltan

- **Aislamiento por empresa.** Todo dato lleva `account_id`. Una consulta con el cliente de servicio
  (`supabaseAdmin()`) salta RLS: filtra por `account_id` a mano. `user_id` es solo el autor y puede
  faltar.
- **Una ruta nueva declara su acceso** (`withRoute`, `requireRole`, `requirePermission` o
  `requireApiKey`) y se añade a `src/lib/api/route-access/cases.ts`.
- **Las migraciones se aplican a mano** en producción, antes del código que las necesita; el código
  anterior tiene que seguir funcionando con ellas. Son idempotentes, transaccionales, con
  `SET search_path` en las funciones `SECURITY DEFINER` y `REVOKE`/`GRANT` explícitos. No edites una
  migración ya aplicada ni `docs/deploy/*.sql` a mano (se regeneran).
- **`main` se despliega sola** (Coolify). No hagas push ni merge a `main` sin que lo pidan.
- **Primero la prueba**: un arreglo trae una prueba que falla sin él.
- **Nada que explique cómo aprovechar un fallo** en commits, comentarios o pruebas: describe la regla
  que se cumple. Ningún nombre de cliente, dominio de producción, clave ni dato personal.
- **Procesos**: arranca solo lo que vayas a parar, y detén ese proceso por su PID. Nunca `pkill` ni
  `killall`.
- Textos de la interfaz en `messages/es.json`, `en.json` y `ko.json`. Documentos y pruebas nuevos, en
  español.
