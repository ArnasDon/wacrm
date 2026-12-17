# Entrega WACRM Next (migraciones 059 a 069)

Llamadas, rol supervisor, permisos por empresa, continuidad y memoria de la
IA, transcripciones, avisos push y posponer chats. El ensayo local parte de
la revisión `c0fbc4a` y la migración `058`. Confirma la revisión y el esquema
activos en producción con las comprobaciones previas.

## Lo que decide el orden

**Con el paso 2 aplicado y sin el puente, la aplicación anterior deja de
servir a quien no es propietario**: admins y agentes no pueden enviar
mensajes. Al revés tampoco vale: el código nuevo necesita las tablas nuevas.
Por eso el orden es:

1. `wacrm-next-1-role.sql`, solo. Inocuo, cualquier día.
2. `wacrm-next-2-main.sql` **y** `wacrm-next-3-compat-open.sql`, los dos en
   **la misma consulta**.
3. Desplegar la aplicación nueva.
4. Cuando **ninguna** instalación use ya `c0fbc4a` contra esta base:
   `wacrm-next-4-compat-close.sql`.

La base la comparte otra instalación con `c0fbc4a`. Mientras siga encendida,
el paso 4 la rompe. Hasta el paso 4, las credenciales cifradas siguen siendo
legibles por los miembros de cada empresa, igual que hoy: no dejarlo abierto
más de lo necesario.

| Archivo | Reejecutable |
|---|---|
| `wacrm-next-1-role.sql` | Sí |
| `wacrm-next-2-main.sql` | No. La segunda vez se detiene sin tocar nada |
| `wacrm-next-3-compat-open.sql` | Sí |
| `wacrm-next-4-compat-close.sql` | Sí |
| `wacrm-next-rollback.sql` | Sí. Solo para volver a la imagen anterior |

El paso 1 va aparte porque el editor de Supabase envía cada ejecución como
una sola transacción, y Postgres no deja usar un valor de enum en la misma
transacción que lo crea (error `55P04`, comprobado).

Todos se generan. Si cambia una migración:

```bash
./scripts/deploy/build-wacrm-next.sh   # regenera los seis archivos SQL
./scripts/deploy/prove-wacrm-next.sh   # los regenera y los ensaya
```

## 1. Comprobaciones previas

En el editor SQL de producción:

- [ ] Pegar `check-applied.sql`. Todo hasta la `058` debe decir `APPLIED`. De
      la `059` a la `069`, y `~ cierre de credenciales`, dirán `MISSING`.
- [ ] Guardar estas cifras para comparar después:

```sql
SELECT (SELECT count(*) FROM public.conversations) AS chats,
       (SELECT count(*) FROM public.messages) AS mensajes,
       (SELECT count(*) FROM public.conversations WHERE ai_autoreply_disabled) AS pausas,
       (SELECT count(*) FROM public.call_sessions) AS llamadas,
       (SELECT count(*) FROM public.contact_tasks) AS tareas;
```

- [ ] Que no haya transacciones largas abiertas:

```sql
SELECT pid, usename, now() - xact_start AS abierta FROM pg_stat_activity
WHERE xact_start < now() - interval '1 minute' AND datname = current_database();
```

- [ ] Invitaciones pendientes que dejarán de servir, porque quien las creó ya
      no puede invitar. Volver a enviarlas después:

```sql
SELECT a.name, i.role, i.label, i.expires_at FROM public.account_invitations i
JOIN public.accounts a ON a.id = i.account_id
LEFT JOIN public.profiles p ON p.user_id = i.created_by_user_id AND p.account_id = i.account_id
WHERE i.accepted_at IS NULL AND i.expires_at > now() AND p.account_role IS DISTINCT FROM 'owner';
```

- [ ] Elegir un momento sin llamadas en curso. Las que estén sonando o
      conectadas durante el cambio pueden quedar sin cerrar en el historial.
- [ ] Anotar en Coolify la imagen o el commit que corre ahora.
- [ ] Confirmar que las dos instalaciones usan el mismo `ENCRYPTION_KEY`.

## 2. Respaldo y prueba de restauración

Un respaldo que nadie ha restaurado no cuenta. Hacen falta Docker, `psql`,
Node y el CLI de Supabase.

**Hacer el respaldo** (cliente 17, como el servidor). `PROD_URL` es la cadena
del *session pooler*. Leerla sin que quede en el historial:

```bash
umask 077; mkdir -p ~/respaldo-wacrm && cd ~/respaldo-wacrm
read -rs PROD_URL && export PROD_URL
volcar() { docker run --rm -e PROD_URL public.ecr.aws/supabase/postgres:17.6.1.167 \
  sh -c 'exec pg_dump "$PROD_URL" -Fc "$@"' sh "$@"; }
volcar -n public > public.dump
volcar --data-only -t auth.users > auth-users.dump
volcar > completo.dump
unset PROD_URL
```

`completo.dump` es el de emergencia. Ninguno incluye los archivos de Storage
ni las claves: ver [respaldo.md](../operations/respaldo.md).

**Crear el stack desechable** (una vez, desde la raíz del repositorio):

```bash
mkdir -p ~/wacrm-proof/supabase
sed -e 's/^project_id.*/project_id = "wacrm-release-proof"/' \
    -e 's/= 543\(2[0-9]\)/= 563\1/' -e 's/= 8083/= 58083/' \
    supabase/config.toml > ~/wacrm-proof/supabase/config.toml
supabase start --workdir ~/wacrm-proof -x studio,postgres-meta,imgproxy,edge-runtime,logflare,vector,supavisor,mailpit
```

**Ensayar:**

```bash
./scripts/deploy/prove-wacrm-next.sh                       # termina en TODO PASA
./scripts/deploy/rehearse-wacrm-next.sh ~/respaldo-wacrm   # con los datos reales
```

El segundo restaura el respaldo, aplica los pasos 1, 2 y 3, y compara cada
fila y columna. Anotar el tiempo que muestra. **No seguir si falla.** Lo único
que puede cambiar en datos existentes es `updated_at` de los chats.

Al terminar, borrar la copia y el stack:

```bash
./scripts/deploy/rehearse-wacrm-next.sh --clean
supabase stop --workdir ~/wacrm-proof --no-backup
```

## 3. Variables de entorno nuevas

En Coolify, disponibles en ejecución. Sin ellas la aplicación arranca y la
función correspondiente queda apagada.

| Variable | Para qué |
|---|---|
| `AUTOMATION_CRON_SECRET` | Ya existía. Sin ella los tres cron responden 503 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Avisos push. Las tres o ninguna. Generar el par una vez con `pnpm exec web-push generate-vapid-keys` y no cambiarlo: cambiarlo invalida las suscripciones |
| `CALL_TURN_URL`, `CALL_TURN_SHARED_SECRET` | Relé para llamadas en redes cerradas. Sin ellas solo se usa STUN y algunas no tendrán audio |
| `WACRM_CALL_PILOT_ACCOUNT_ID`, `WACRM_CALL_PILOT_PHONE_NUMBER_ID` | Limitan a una empresa y una línea quién puede **encender** reparto, salientes y transcripción. Poner las dos antes del despliegue. No apagan lo que ya estuviera encendido |

## 4. Aplicar

- [ ] Paso 1: pegar `wacrm-next-1-role.sql` y ejecutar.
- [ ] Paso 2: en una consulta nueva, pegar `wacrm-next-2-main.sql` y, debajo,
      `wacrm-next-3-compat-open.sql`. Ejecutar todo junto, una vez. Si el
      editor avisa de operaciones destructivas, es por los `DROP POLICY`.
- [ ] `check-applied.sql`: todo `APPLIED` y `registrado`, salvo
      `~ cierre de credenciales`, que queda `MISSING` hasta el paso 4.
- [ ] Repetir las cifras del punto 1. No pueden bajar.
- [ ] Pausas antiguas protegidas: debe dar cero.

```sql
SELECT count(*) FROM public.conversations
WHERE ai_autoreply_disabled AND ai_pause_reason IS NULL;
```

- [ ] Desde la aplicación **anterior**, con un agente: enviar un mensaje a un
      número de prueba. Si falla, el puente no está puesto.
- [ ] Desplegar la aplicación nueva.

Si el paso 2 da error, no quedó nada aplicado. `lock timeout` o `deadlock`
significan que había actividad: repetir. Si el editor corta la conexión por
tiempo, mirar `check-applied.sql` antes de repetir.

## 5. Tareas programadas

Cada minuto, con el encabezado `x-cron-secret` igual a
`AUTOMATION_CRON_SECRET`:

| Método | Ruta | Si falta |
|---|---|---|
| `POST` | `/api/calls/cron` | No avanzan el reparto, las llamadas perdidas ni las transcripciones |
| `GET` | `/api/automations/cron` | No vuelven los chats pospuestos ni siguen las automatizaciones con espera |
| `GET` | `/api/ai/summary/cron` | No hay resúmenes ni se purga la memoria vencida |

Y cada cinco minutos, con el mismo encabezado:

| Método | Ruta | Si falta |
|---|---|---|
| `GET` | `/api/flows/cron` | Un flujo abandonado sigue abierto y toma mensajes de días después como respuesta |

La lista completa y al día está en
[tareas-programadas.md](../operations/tareas-programadas.md).

Apuntarlas a la instalación nueva. Comprobar que cada una responde 200, y 401
sin el encabezado.

## 6. Comprobaciones tras el despliegue

- [ ] Propietario, admin y agente entran, ven la bandeja y envían un mensaje.
- [ ] Un agente abre una imagen recibida y una plantilla se sincroniza con un
      admin.
- [ ] Un chat con la IA pausada de antes sigue pausado al recibir un mensaje.
- [ ] Una llamada entrante suena, se contesta y queda en el historial.
- [ ] Un chat pospuesto vuelve a la bandeja a su hora.
- [ ] El panel de inicio carga en pocos segundos con un agente.
- [ ] Un usuario de una empresa no ve nada de la otra.
- [ ] Sin errores `42501` ni `permission denied` en los registros.

Mientras el puente siga abierto, el servidor lo recuerda una vez al día en el
registro (`compat_bridge_open`) y, con `OPERATOR_ACCOUNT_ID` definida, al
propietario de esa empresa dentro de la aplicación. **Anotar aquí la fecha
prevista de cierre y quién lo hace:** ____

**Cerrar el puente** cuando la instalación anterior esté apagada: ejecutar
`wacrm-next-4-compat-close.sql` y confirmar que `check-applied.sql` queda
entero en `APPLIED`. Repetir las dos primeras comprobaciones.

## 7. Apagar una función en una empresa

Preferir Configuración. En SQL, con el `id` de la empresa:

```sql
-- Reparto, llamadas salientes y transcripción. Las entrantes siguen sonando.
UPDATE public.call_workspace_settings SET distribution_enabled = false,
  outbound_enabled = false, transcription_enabled = false WHERE account_id = '<id>';
-- Respuestas automáticas de la IA (también deja de aprender memoria nueva).
UPDATE public.ai_configs SET auto_reply_enabled = false WHERE account_id = '<id>';
-- Permisos personalizados: volver a los predeterminados.
DELETE FROM public.workspace_role_permissions WHERE account_id = '<id>';
-- Avisos push: borra los dispositivos, que pueden volver a suscribirse.
DELETE FROM public.web_push_subscriptions WHERE account_id = '<id>';
```

- **Push**, para todas las empresas: quitar las tres variables `VAPID_*`.
- **Proponer aprendizajes**: quitar ese permiso por rol en Permisos por rol.
- **Posponer** no tiene interruptor.

## 8. Volver a la imagen anterior

No hace falta deshacer la 059 a 069, y no conviene: se perdería lo creado
desde entonces.

1. Ejecutar `wacrm-next-rollback.sql`. **Guardar la lista que muestra**: son
   los supervisores, que pasan a agente porque `c0fbc4a` no conoce ese rol y
   los dejaría fuera. Los enlaces de invitación que ellos crearon dejan de
   servir. También borra las invitaciones de supervisor pendientes
   y devuelve a la bandeja los chats pospuestos.
2. Redesplegar en Coolify la imagen anotada en el punto 1.
3. Detener `/api/calls/cron`, que en esa imagen no existe.

Se conservan mensajes, memoria, transcripciones, tareas y permisos. Con la
imagen anterior, un chat que la IA nueva pausó por límite o inactividad sigue
pausado hasta que alguien la reactive. Para volver a la versión nueva,
desplegarla, devolver el rol a los supervisores y, cuando toque, cerrar el
puente.

Restaurar el respaldo completo es el último recurso: la base es compartida y
se perdería todo lo ocurrido desde la copia, **en las dos instalaciones**.

## 9. Qué rompe `c0fbc4a` con el esquema nuevo

Comprobado con las consultas de esa revisión contra la API, antes y después.

**Lo resuelve el puente:**

| Código (`c0fbc4a`) | Qué ve el usuario sin el puente |
|---|---|
| `src/lib/whatsapp/send-message.ts:252`, `api/whatsapp/react/route.ts:91` | Admin y agente no envían ni reaccionan: «WhatsApp not configured» |
| `api/whatsapp/media/[mediaId]/route.ts:72` | Quien no es propietario no abre fotos, audios ni documentos |
| `api/whatsapp/broadcast/route.ts:113`, `templates/submit/route.ts:141`, `templates/sync/route.ts:133`, `templates/[id]/route.ts:128` y `:250` | Admin no envía campañas ni gestiona plantillas |
| `components/inbox/inbox-workspace.tsx:257`, `api/whatsapp/config/route.ts:90`, `components/settings/settings-overview.tsx:128` | Aviso falso de WhatsApp desconectado |
| `src/lib/ai/config.ts:42` (borrador y playground), `api/ai/test/route.ts:46`, `api/ai/config/route.ts:47`, `:185`, `:275`, `:286`, `:317` | Borradores con IA y su configuración fallan para todos, propietario incluido |
| `src/lib/ai/config.ts:105` (`api/ai/knowledge/route.ts:73`, `[id]/route.ts:80`, `reindex/route.ts:34`) | Guardar o reindexar conocimiento «funciona», pero **borra los vectores** y deja solo búsqueda por palabras. Reindexar después lo repara |
| `src/hooks/use-incoming-calls.ts:112` | La llamada suena, pero llega sin oferta de audio y no se puede contestar |
| `api/ads/accounts/route.ts:138` | El propietario no conecta ni renueva Meta Ads |
| `src/lib/ai/auto-reply.ts:79` | Tras cerrar un chat, la IA no vuelve a responder a ese cliente |

**Queda aun con el puente:**

| Código (`c0fbc4a`) | Efecto |
|---|---|
| `components/inbox/message-thread.tsx`, `src/hooks/use-message-sync.ts` | El agente solo ve en el hilo las llamadas que atendió (o perdidas que le tocaban a él), y el viewer ninguna. También en la versión nueva, y afecta al historial |
| `src/lib/auth/account.ts:232`, `src/hooks/use-auth.tsx:308` | Un supervisor no puede entrar. No asignar ese rol hasta retirar la versión anterior |
| `src/lib/whatsapp/call-webhook.ts:172` y `:212` | Las llamadas que atienda la versión anterior no guardan línea ni resultado: sin tarea de devolución ni seguimiento |
| `components/inbox/contact-sidebar.tsx:251` | Un viewer ya no completa las tareas que creó cuando era agente |
| `app/(dashboard)/contacts/page.tsx:275` y `:320` | Un agente no puede borrar un contacto con llamadas transcritas, y en un borrado múltiple falla toda la selección. Es deliberado y solo ocurre si alguien activó la transcripción |
| `api/invitations/[token]/redeem` | Un enlace cuyo autor ya no puede invitar da «Invitation not found». Es deliberado; ver el límite de abajo |

Las automatizaciones y los flujos no se ven afectados: `c0fbc4a` los escribe
desde el servidor, y los administradores conservan la lectura de ejecuciones.

## Límites conocidos

- Un enlace de invitación cuyo autor ya no puede invitar **se muestra como
  válido**: la persona llega a crear su cuenta y solo entonces falla, y se
  queda en una empresa propia y vacía. Revisar la lista del punto 1.
- `full-install.sql` abre durante su ejecución el permiso por defecto de la API
  que Supabase retiró en proyectos nuevos, y lo deja como estaba. De la 059 en
  adelante cada migración concede lo suyo.
- El ensayo reproduce el envío del editor SQL con el mismo tipo de consulta,
  no el editor de Supabase Cloud.
