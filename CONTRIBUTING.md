# Contribuir

Gracias por querer mejorar WACRM. Este documento dice cómo se propone, se prueba y se formatea un
cambio. Para preparar el entorno, [docs/desarrollo.md](./docs/desarrollo.md).

## Antes de empezar

- Para un cambio no trivial, abre antes una incidencia: así se comprueba que encaja.
- **Problemas de seguridad: no uses incidencias públicas.** Sigue [.github/SECURITY.md](./.github/SECURITY.md).
- Una incidencia de fallo lleva el commit, dónde corre (local, Coolify u otro) y los registros, sin
  tokens.

## Un cambio

```bash
git checkout -b mi-cambio          # parte siempre de la última main
pnpm dev:setup && pnpm dev         # entorno local
```

Antes de abrir el PR:

| Comando | Para qué |
|---|---|
| `pnpm typecheck` | Tipos (`tsc --noEmit`) |
| `pnpm lint` | ESLint |
| `pnpm format:changed` | Formatea **solo el código que cambias** |
| `pnpm test:unit` | Pruebas sin base de datos |
| `pnpm test:db` | Pruebas con base real, si tocas políticas, SQL o rutas ([guía](./docs/testing/db.md)) |
| `pnpm build` | Build de producción |
| `pnpm test:e2e` | Navegador, si tocas pantallas o la sesión ([guía](./docs/testing-e2e.md)) |

Reglas:

- **Primero la prueba**: un arreglo trae una prueba que falla sin él y comprueba el comportamiento,
  no la implementación.
- **Formato**: se formatea el código que cambias (`pnpm format:changed`), no el repositorio entero
  (hay cientos de archivos anteriores a la regla). No reformatees archivos que no tocas; si formatear uno
  que sí tocas cambia mucho su aspecto, ponlo en un commit aparte.
- **Migraciones**: archivo nuevo en `supabase/migrations/` con el siguiente número, idempotente, en
  una transacción y con su número en `schema_release`. Regenera los bundles
  (`scripts/deploy/bundle-migrations.sh`, `pnpm check:bundles`) y los tipos (`pnpm gen:types`). Nunca
  edites una migración que ya se aplicó. El orden respecto al despliegue está en
  [docs/deploy/README.md](./docs/deploy/README.md).
- **Rutas API**: cada una declara su rol o su alcance, y se registra en
  `src/lib/api/route-access/cases.ts`.
- **Dependencias**: justifica una nueva en el PR y ejecuta `pnpm licenses`.
- **Textos de la interfaz**: van en `messages/es.json`, `en.json` y `ko.json`.
- **Idioma**: documentos y pruebas nuevos, en español. No se traduce lo que ya existe.
- **Commits**: convencionales (`fix(inbox): …`); la primera línea, en imperativo y breve; el cuerpo
  explica el porqué. Un cambio lógico por PR.
- **Repositorio público**: ni commits, ni comentarios ni pruebas explican cómo aprovechar un fallo;
  describen la regla que se cumple. Nada de nombres de clientes, dominios de producción ni datos
  personales.

## Origen del proyecto

WACRM parte de [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) (MIT). Un arreglo del original
no se une con `git merge`: los dos han cambiado los mismos archivos y los números de migración
significan cosas distintas. Se revisan cada semana los avisos
(`pnpm audit:upstream`, [registro](./docs/security/upstream-advisories.md)) y los arreglos que
convenga se portan a mano, con prueba, anotando el motivo.

## Licencia

MIT ([LICENSE](./LICENSE)). Lo que aportes se publica con la misma licencia.
