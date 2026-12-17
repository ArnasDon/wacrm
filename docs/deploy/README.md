# Bundles de despliegue

Este proyecto no tiene un ejecutor de migraciones en producción: el SQL se
pega a mano en el editor de Supabase Cloud. Los archivos de esta carpeta son
los que se pegan, y **todos se generan** desde `supabase/migrations/` con
`scripts/deploy/bundle-migrations.sh` — nunca se editan a mano, o dejan de
coincidir con lo que corre en local.

## Desplegar en Coolify

Si lo que buscas es *"¿qué SQL corro y en qué orden para hacer un deploy?"*,
está en **[coolify.md](coolify.md)**: el orden de los bundles, las dos
comprobaciones que el catálogo no puede hacer por ti, y los cambios de
comportamiento que conviene avisar antes de desplegar.

## WACRM Next (059 a 069)

La entrega más reciente, y la única que **no** es solo aditiva: rompe la
aplicación anterior si se aplica sin su puente. El orden, los ensayos y la
vuelta atrás están en **[wacrm-next.md](wacrm-next.md)**.

## Inbox: lectura compartida (054)

El bundle incremental es `inbox-read-state.sql`. Preserva los contadores
históricos válidos y añade reconocimientos por mensaje. No usar un reset ni
poner los contadores en cero. El preflight, compatibilidad y verificaciones
están en [inbox-unread-and-mobile.md](../testing/inbox-unread-and-mobile.md).

## Adjuntos y resúmenes de IA

En una base existente, aplicar `ai-attachments-summaries.sql` antes de
actualizar la aplicación. El bundle añade los ajustes de IA por cuenta,
las notas protegidas y los trabajos de resumen. Cada cuenta puede activar
los resúmenes diarios y al cierre de forma independiente. Usar Node 24
para construir y probar esta entrega, igual que en CI.

## Cuál usar

| Situación | Archivo |
|---|---|
| **Desplegar en un servicio nuevo, desde cero** | `full-install.sql` |
| Actualizar una base que ya está en producción | el bundle de la release correspondiente |
| Saber qué falta aplicar en una base | `check-applied.sql` |

### `full-install.sql` — instalación nueva

Contiene las 87 migraciones (001 a 087) en orden, en un solo archivo. Es lo
que hay que correr cuando se levanta el CRM en una cuenta de Supabase nueva:
otro cliente, otro entorno, una migración de proveedor.

Se corre **una vez**, antes de desplegar el código de la aplicación.

Después, `check-applied.sql` debe reportar todas las filas como `APPLIED`.

### El registro de aplicación

Desde la migración 053 **cada bundle deja constancia de haberse
aplicado** en la tabla `schema_release`, una fila por migración. Ya no
hay que deducir del esquema qué le falta a un proyecto: se pregunta.

`check-applied.sql` muestra las dos cosas juntas, y lo interesante es
cuándo **no** coinciden:

| `status` | `registro` | Qué significa |
|---|---|---|
| APPLIED | registrado | Todo en orden. |
| APPLIED | sin registrar | El objeto está pero nadie anotó el bundle. Normal en proyectos anteriores a la 053 — el relleno retroactivo solo registra lo que puede comprobar. En uno reciente, significa que el editor cortó el script antes del final. |
| MISSING | registrado | **El caso que este cruce existe para cazar.** Alguien lo dio por aplicado y no lo está: un script cortado a la mitad deja exactamente esto. |

El bloque de registro va al **final** de cada bundle a propósito. Si el
editor de Supabase corta el script —pasa, y por eso más abajo se
explica cómo correrlo por tramos— la fila no se escribe, y la
discrepancia salta. Registrar al principio habría dado por bueno un
bundle a medio aplicar.

Reaplicar un bundle no duplica filas ni reescribe la fecha
(`ON CONFLICT DO NOTHING`): la primera aplicación es el dato con valor
forense, la repetición no.

> **No es reejecutable.** Se detiene al empezar si el CRM ya está instalado:
> la 054 confirma su propia transacción, así que repetirlo dejaría funciones y
> políticas viejas encima de las nuevas. También confirma tras la 060, porque
> Postgres no deja usar un valor de enum en la misma transacción que lo crea;
> los avisos sobre `COMMIT` son normales. Si falla a medias, empezar otra vez
> en un proyecto vacío.
>
> **Pesa ~420 KB.** Si el editor de Supabase se atraganta o reporta un error
> de sintaxis que no tiene sentido, no es el SQL: es su separador de
> sentencias del lado del cliente. Cada migración empieza con un banner
> `-- ####` y son independientes en ese orden, así que se puede correr por
> tramos copiando de banner a banner.

### Números de migración

- Un número, un archivo. Antes de elegir el siguiente, mirar
  `supabase/migrations/` en `main`.
- **Un parche del proyecto original no conserva su número.** Las dos historias
  usan los mismos desde la 037, y `schema_release` no sabría distinguirlos: lo
  daría por aplicado. Se renumera con el siguiente libre y su cabecera cita el
  original, por ejemplo `-- Origen: upstream 055_authz_membership_holes`.
- Toda migración termina registrándose en `schema_release`. La aplicación
  compara ese registro con sus propios archivos: si falta una, `/api/health`
  responde 503 y una instalación con esa comprobación activa conserva la versión
  anterior ([arranque y salud](../operations/arranque-y-salud.md)).
- Si una migración se aplica **después** de desplegar, añadir su número a
  `AFTER_DEPLOY` en `src/lib/observability/schema.ts`.

### Bundles por release — base existente

`owner-only-settings.sql`, `brand-display.sql`, `contact-tasks.sql`,
`calls.sql`, `account-appearance.sql`, `ads-attribution.sql`,
`revoke-public-execute.sql`, `schema-release.sql`, etc. Cada uno cubre una
entrega concreta, y todos registran su paso en `schema_release`.

> **`revoke-public-execute.sql` (052) no es una mejora, es un parche de
> seguridad.** Hasta aplicarlo, once funciones `SECURITY DEFINER` —que se
> saltan RLS por definición— son invocables con la clave `anon`, la que va
> dentro del bundle del navegador. Comprobado: un solo POST anónimo a
> `rpc/record_webhook_failure` desactivaba el webhook de cualquier
> inquilino. Aplícalo en **todos** los proyectos de cliente antes que
> cualquier otra cosa pendiente, y confirma con `check-applied.sql`.

Se mantienen uno por release a propósito: al pegarlos a mano, *"¿cuál me
falta correr?"* es exactamente la pregunta que un archivo fusionado vuelve
imposible de responder. `full-install.sql` no los reemplaza — resuelve un
problema distinto (empezar de cero, donde no hay historial que consultar).

**No corras `full-install.sql` sobre una base en producción** para "ponerla al
día". Reejecuta todas las migraciones cuando lo que necesitas son las que
faltan, y se detiene con error si el CRM ya está instalado. Usa `check-applied.sql` para saber cuáles
son y corre solo esos bundles.

## Regenerar

Tras añadir una migración nueva, hay cuatro cosas que hacer:

```bash
# 1. El bundle de la release nueva
TITLE="mi release" ./scripts/deploy/bundle-migrations.sh docs/deploy/mi-release.sql 054

# 2. Los de WACRM Next y el de instalación completa (toma todas las
#    migraciones de la carpeta)
./scripts/deploy/build-wacrm-next.sh

# 3. Ensayarlos en bases desechables
./scripts/deploy/prove-wacrm-next.sh
```

4. Añadir la fila correspondiente en `check-applied.sql`, detectando algo que
   solo esa migración cree.

> El script recibe los números como argumentos separados. En zsh, pasar una
> variable con saltos de línea **no** los separa: se manda como un solo
> argumento y el bundle sale vacío salvo la cabecera. Escríbelos en línea.

## Verificar un bundle antes de confiar en él

Lo que se hizo con `full-install.sql`, y conviene repetir si se regenera:

```bash
# 1. Aplica desde cero como script único, sin errores
psql "$DB_URL" -v ON_ERROR_STOP=1 -f docs/deploy/full-install.sql

# 2. Y produce el mismo esquema que las migraciones una a una
npx supabase db reset --local
```

Comparando tablas, columnas, políticas, funciones, índices y restricciones,
ambos caminos deben dar exactamente el mismo resultado.

## Nota sobre `supabase db reset` y la migración 047

Tras un `db reset` local, `check-applied.sql` reporta `047 owner-only
settings` como MISSING aunque la migración corrió. No es un fallo: el CLI de
Supabase reaplica su propio `GRANT ALL ON ALL TABLES` **después** de las
migraciones, y eso vuelve a abrir los permisos por columna que la 047
restringe. Solo pasa en local; producción aplica el bundle una vez y no corre
nada después. Para restaurarlo sin resetear:

```sql
REVOKE UPDATE ON accounts FROM authenticated;
GRANT UPDATE (name, default_currency) ON accounts TO authenticated;
```
