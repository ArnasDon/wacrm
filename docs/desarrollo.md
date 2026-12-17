# Guía de desarrollo

De un clon recién hecho a iniciar sesión y ver un chat, en unos 20 minutos. Esta es la guía única;
las demás ([pruebas manuales de anuncios](pruebas-local.md), [E2E](testing-e2e.md),
[pruebas con base real](testing/db.md)) parten de aquí.

## Requisitos

| Herramienta | Versión | Nota |
|---|---|---|
| Node | 24 (acepta 22 a 25) | `jsdom` no arranca en Node 20 |
| pnpm | el de `packageManager` | `corepack enable`; `npm install` se rechaza a propósito |
| Docker | cualquiera reciente | Supabase local corre en contenedores |
| Supabase CLI | 2.117.0 | la versión que usa CI |

## De cero a un chat

```bash
git clone https://github.com/lrojascode/wacrm.git && cd wacrm
corepack enable && pnpm install --frozen-lockfile
pnpm dev:setup      # arranca Supabase local, crea .env.local y un usuario
pnpm dev            # http://localhost:3000
```

Entra en <http://localhost:3000/login> con el correo y la clave que imprime `pnpm dev:setup`.
Verás una conversación de ejemplo en la bandeja. La primera vez, `dev:setup` descarga las imágenes
de Docker (unos minutos).

### Qué hace `pnpm dev:setup`

1. Si Supabase local no está en marcha, ejecuta `pnpm supabase:start:inbox:test`. Esto aplica
   `supabase/migrations/*` y `supabase/seed.sql`.
2. Crea `.env.local` con las claves locales **solo si no existe**. Si ya tienes uno, no lo toca.
3. Deja un usuario de desarrollo con contraseña conocida (el registro público está cerrado), pone
   nombre a su empresa y añade un contacto, una conversación y un mensaje de ejemplo.

Es idempotente: puedes repetirlo. Solo trabaja con bases locales: si la URL de Supabase de tu
`.env.local` no es `127.0.0.1` o `localhost`, se detiene sin tocar nada.
Opciones: `--no-start` (no arranca Supabase), `--from-env` (toma las claves del entorno).

### Sin tráfico externo: `pnpm dev:mock`

`pnpm dev:mock` es `next dev` con Meta, OpenAI y Anthropic sustituidos por los mismos dobles que
usa la suite E2E. Un mensaje enviado aparece como enviado y no sale nada a Internet, así que puedes
probar a mano una respuesta de IA o un envío sin credenciales reales. También activa
`WHATSAPP_TEMPLATES_DRY_RUN`. Se niega a correr si la base no es local o si `NODE_ENV` es
`production`. **Nunca lo uses en un despliegue**: los mensajes reales se perderían.

### Un mensaje entrante de prueba

Con la aplicación en marcha:

```bash
node scripts/dev/simulate-inbound.mjs --phone-number-id 999888777 --name "Ana" --text "Hola"
```

Firma el mismo payload que Meta y lo envía al webhook local (la cabecera del script
lista las opciones, entre ellas la simulación de un anuncio con `--ad-id`).
El `200` solo confirma la recepción. Si el contacto no aparece, mira el registro del servidor: lo
habitual es una `ENCRYPTION_KEY` distinta de la de desarrollo. El token de WhatsApp de
`supabase/seed.sql` está cifrado con
`00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff`, que es la que escribe
`pnpm dev:setup`. Esa clave es pública: sirve solo en local, y producción la rechaza.

## Variables

`.env.local.example` documenta todas. En local solo hacen falta las que escribe `dev:setup`:
URL y claves de Supabase, `ENCRYPTION_KEY`, `META_APP_SECRET`, `AUTOMATION_CRON_SECRET` y
`TEST_DB_URL` (para las pruebas con base real). Las claves reales de Meta o de la IA no se
necesitan en local si usas `pnpm dev:mock`.

## Probar

| Qué | Comando | Necesita |
|---|---|---|
| Unitarias y de componentes | `pnpm test:unit` | nada |
| Con base real (RLS, restricciones, rutas) | `pnpm test:db` | Supabase local ([testing/db.md](testing/db.md)) |
| Todo vitest | `pnpm test` | Supabase local |
| SQL (`supabase/tests/*.sql`) | `psql -v ON_ERROR_STOP=1 -f …` | Supabase local |
| Navegador | `pnpm test:e2e` | Supabase local, y cerrar `pnpm dev` ([testing-e2e.md](testing-e2e.md)) |
| Tipos y lint | `pnpm typecheck`, `pnpm lint` | nada |

## Cambiar el esquema

- Las migraciones se aplican **a mano** en producción: `supabase/migrations/NNN_*.sql`, idempotentes
  y en una transacción, con su número registrado en `schema_release`. El procedimiento y el orden
  respecto al despliegue están en [deploy/README.md](deploy/README.md).
- Tras una migración nueva, regenera los archivos de `docs/deploy`
  (`scripts/deploy/bundle-migrations.sh`; `pnpm check:bundles` los comprueba) y los tipos de la base:

  ```bash
  pnpm gen:types      # reescribe src/types/database.ts desde la base local migrada
  ```

  Una prueba `db` falla si ese archivo no coincide con el esquema.
- **Tipos.** `src/types/database.ts` es generado; `src/types/index.ts` son las interfaces escritas a
  mano que usa la interfaz. `supabaseAdminTyped()` (en `src/lib/supabase/admin.ts`) devuelve el cliente
  de servicio con los tipos generados; las rutas nuevas pueden usarlo, y las existentes pasan a él
  cuando se tocan.
- Una ruta nueva se declara en `src/lib/api/route-access/cases.ts` (ver [testing/db.md](testing/db.md)).

## Formato

Regla: se formatea **el código que cambias**, no todo el repositorio. Hay cientos de archivos anteriores a
la regla que no cumplen `.prettierrc`, y reformatearlos de golpe complicaría traer arreglos del
original y ocultaría los cambios reales en la revisión.

```bash
pnpm format:changed                 # formatea el código que cambiaste respecto de origin/main
pnpm format:changed -- --check      # solo comprueba (lo que corre CI en un PR, sin bloquear por ahora)
```

- Cuenta el código (`ts`, `tsx`, `js`, `mjs`, `css`). Markdown, JSON y YAML conservan su
  disposición manual, y los archivos generados (`src/types/database.ts`) están en `.prettierignore`.
- Si formatear un archivo existente cambia mucho su aspecto, súbelo en un commit aparte para que la
  revisión lea la lógica sin ruido.
- `pnpm format` y `pnpm format:check` actúan sobre todo el árbol: no los uses para preparar un cambio.

## Dependencias y licencias

Tras añadir o actualizar una dependencia de producción:

```bash
pnpm licenses       # regenera THIRD_PARTY_NOTICES.md; falla ante una licencia sin revisar
```

Ver [security/dependencies.md](security/dependencies.md).

## Revisión semanal del proyecto original

```bash
pnpm audit:upstream
```

Lista los avisos de seguridad del repositorio original sin clasificar. Se anotan en
[security/upstream-advisories.md](security/upstream-advisories.md). No usa servicios de pago ni
activa nada en GitHub.

## Problemas frecuentes

| Síntoma | Causa y arreglo |
|---|---|
| `npm install` falla | Es intencionado. `corepack enable && pnpm install --frozen-lockfile` |
| `is already used` al lanzar E2E | Hay un `pnpm dev` abierto: ciérralo |
| El login «no hace nada» | Abre `http://localhost:3000`, no `127.0.0.1`: el servidor de desarrollo solo acepta el WebSocket desde `localhost` y la página no hidrata |
| `pnpm test:db` se detiene antes de empezar | Falta Supabase o una variable de `.env.local`; el mensaje dice cuál |
| El simulador devuelve 200 y no aparece el contacto | `ENCRYPTION_KEY` distinta de la de desarrollo (arriba) |

## Más

[Arquitectura](architecture/README.md) · [API pública](public-api.md) · [MCP](mcp.md) ·
[Despliegue](deploy/README.md) · [Operación](operations/arranque-y-salud.md) ·
[Seguridad de dependencias](security/dependencies.md)
