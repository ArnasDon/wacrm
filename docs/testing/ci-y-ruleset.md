# CI y protección de `main`

## Qué comprueba cada flujo

| Flujo | Job (nombre del check) | Qué hace |
|---|---|---|
| `ci.yml` | `Lint, typecheck, test, build` | Lint, tipos, `pnpm test:unit` (proyectos `unit` y `dom`), `pnpm check:bundles` y build |
| `ci.yml` | `Pruebas con base real` | Arranca Supabase local, ejecuta `supabase/tests/*.sql` con `psql -v ON_ERROR_STOP=1` y `pnpm test:db` |
| `ci.yml` | `Auditoría de dependencias` | `pnpm audit:ci`; también corre a diario, sin que nadie empuje nada |
| `e2e.yml` | `Playwright (desktop + mobile)` | E2E con Supabase local. Navegadores en caché por versión; la descarga tiene tope de 9 minutos y un reintento |
| `ads-sync.yml` | `Sync ad accounts` | Llama a `/api/ads/sync` cada día (no es un check de PR) |

Todos los flujos declaran `permissions: contents: read` y fijan cada acción por SHA de 40
caracteres, con la versión en un comentario. Dependabot (`github-actions`) propone las
actualizaciones; no cambies un SHA a mano sin comprobar que corresponde a la etiqueta anotada.

### Bundles de `docs/deploy`

`pnpm check:bundles` (`scripts/deploy/check-bundles.sh`) vuelve a generar cada bundle a partir de
la línea de regeneración de su propia cabecera, regenera el puente de compatibilidad y falla si
`git diff` no está vacío. Si falla: ejecuta `./scripts/deploy/build-wacrm-next.sh`, revisa el
diff y súbelo junto con la migración que lo causó.

## Ruleset de `main` (preparado, sin activar)

`.github/rulesets/main.json` exige PR, los cuatro checks de la tabla, sin force-push
y sin borrado de la rama. No exige aprobación de terceros: con un solo mantenedor
bloquearía el trabajo. Está con `"enforcement": "disabled"`: importarlo no cambia nada.

**No lo actives hasta que Actions vuelva a crear ejecuciones.** Un check obligatorio que nunca
llega deja todos los merges pendientes para siempre (OPS-001 y OPS-002).

### Pasos, con la cuenta propietaria

1. Diagnóstico de OPS-001 (nada de esto se ha hecho desde el repositorio):
   1. Abrir `github.com/lrojascode/wacrm/actions` y leer cualquier banner.
   2. Revisar Settings → Billing and licensing y los correos de GitHub del 22 y 23 de octubre de 2026.
   3. En Actions → Ads sync, pulsar **Run workflow**. Esto sincroniza anuncios en producción, igual que el cron diario.
   4. Comprobar si otro repositorio de la misma cuenta ejecuta Actions: separa un bloqueo de cuenta de uno de repositorio.
   5. Si nada lo explica, abrir un ticket en GitHub Support con el repositorio, la última ejecución (`39794853330`) y el commit `4357181`.
2. Con Actions funcionando, abrir una PR de prueba con un fallo de lint deliberado: debe mostrar los cuatro checks y quedar en rojo. Ciérrala sin fusionar.
3. Dejar que los cuatro checks se ejecuten al menos una vez (GitHub solo ofrece como obligatorios los nombres que ya vio).
4. Settings → Rules → Rulesets → New ruleset → Import a ruleset → `.github/rulesets/main.json`. Cambiar `Enforcement status` a **Active** y guardar.
5. Comprobar: un push directo a `main` se rechaza; una PR con un check en rojo no se puede fusionar.
6. Settings → Actions → General → marcar **Require actions to be pinned to a full-length commit SHA** (SUP-003; todo `uses:` ya cumple).
7. Settings → Code security → activar Dependency graph, Dependabot alerts y Dependabot security updates (SUP-001). Aparecerá una primera tanda de PR.

### Despliegue (OPS-002, pendiente de decisión)

Mientras Coolify despliegue cada push a `main`, el ruleset impide que llegue código en rojo pero
no ata el despliegue al orden «SQL antes que código». Opciones, de menos a más trabajo:

- En toda entrega con migraciones, apagar el autodespliegue en Coolify, pegar el SQL y volver a
  encenderlo.
- Desactivar el autodespliegue y llamar al webhook de Coolify desde un job que dependa de los
  checks. Necesita un secreto nuevo con el token de despliegue; no se ha implementado.

### Deshacer

Settings → Rules → Rulesets → `main protegido` → Enforcement status: **Disabled**. Con Actions
parado es la salida si los merges quedan bloqueados.

## Overrides de seguridad en `package.json`

Cada override corrige un aviso de un paquete transitivo. Retíralo cuando la dependencia directa
que lo arrastra ya exija la versión corregida: `pnpm why <paquete>` lo dice.

| Override | Aviso | Retirar cuando |
|---|---|---|
| `semver@7: ^7.8.6` | GHSA-rfgr-cjwv-66j6 (por `sharp`) | `sharp` pida `semver >=7.8.6` |
| `semver@6: ^6.3.2` | GHSA-rfgr-cjwv-66j6 (por `next` › `styled-jsx` › `@babel/core`) | `next` traiga un `@babel/core` con `semver@6.3.2` o superior |
| `ip-address: ^10.7.4` | GHSA-rxp7-6hxx-x8q5 (por `shadcn`) | `shadcn` pida `ip-address >=10.7.4` |

`minimatch` 10.2.5 (dos avisos moderados, solo desarrollo, por `eslint-config-next`) queda sin
corregir: exige pasar a la 11 y espera a `typescript-eslint`. `audit:ci` bloquea solo altos y
críticos, por diseño.
