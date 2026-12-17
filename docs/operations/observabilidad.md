# Observabilidad

Todo lo de esta página funciona sin contratar nada. Los avisos fuera del registro son opcionales.

## Registro

Cada línea es un objeto JSON con `time`, `level`, `event` y los identificadores que se conozcan: `account_id`, `conversation_id`, `wamid_ref`, `request_id`, `code`. Nunca lleva teléfonos, texto de mensajes ni credenciales.

### Seguir un mensaje

El identificador de WhatsApp (`wamid`) lleva dentro el teléfono del cliente, así que no se escribe. En su lugar va `wamid_ref`: los 16 primeros caracteres de su SHA-256. Es siempre el mismo para el mismo mensaje y no permite recuperar el número.

```bash
# En un terminal, desde el wamid
printf %s "wamid.XXXX" | shasum -a 256 | cut -c1-16
```

```sql
-- O desde la base, con el id interno del mensaje
SELECT left(encode(sha256(convert_to(message_id, 'UTF8')), 'hex'), 16)
FROM public.messages WHERE id = '<id>';
```

Buscar ese valor en los registros de Coolify devuelve recepción, motores, envío y estado de ese mensaje, en orden.

### Escribir una línea

```ts
import { log, withLogContext } from '@/lib/observability/log'

await withLogContext({ accountId, wamid }, async () => {
  log.event('message.received', { code: message.type })
  await runEngines() // sus líneas llevan ya la empresa y el mensaje
})
```

Nombre constante, `sujeto.resultado`; lo que varía va en campos. En `withRoute` y `withCron` el contexto ya está puesto.

## Alertas

El servidor se mira a sí mismo una vez por minuto y escribe `operations.alert` la primera vez, cada hora mientras siga, y `operations.recovered` al resolverse.

| Código | Qué pasa | Qué hacer |
|---|---|---|
| `cron_stopped:<tarea>` | No corre desde hace más de lo debido | Mirar el programador: [tareas](tareas-programadas.md) |
| `cron_failing:<tarea>` | Corre y falla varias veces seguidas | Buscar `cron.failed` con ese nombre |
| `queue_stuck:<cola>` | Hay trabajo vencido hace más de 5 minutos | Ver si la tarea corre y cuánto tarda |
| `schema_missing` | Falta una migración | Aplicarla: [coolify.md](../deploy/coolify.md) |
| `database_unavailable` | Supabase no responde en 5 s | Estado de Supabase |
| `browser_errors` | A alguien se le rompió una pantalla | Buscar `browser.error` |
| `server_errors` | Un error sin atender en el servidor | Buscar `request.failed` |

### Recibirlas

Elegir una. Sin ninguna, las alertas solo están en el registro.

- **Un webhook.** Definir `OPS_ALERT_WEBHOOK_URL` con el de Slack, Discord o n8n. Llega en menos de 5 minutos. No avisa si se cae el propio servidor.
- **Un vigilante externo** que pida cada minuto `/api/health` y `/api/health/operations` y avise con 3 fallos seguidos. Es el único que nota que cayó el servidor. Sirve cualquiera, también una tarea de n8n en otra máquina.

Lo recomendable es tener las dos.

Las rutas anteriores no reciben datos de clientes, y las alertas tampoco los llevan: un servicio externo no vería más que el estado.

## Errores del navegador

Una pantalla que falla muestra «Reintentar» y conserva el menú. El error se envía a `/api/health/client-error`, que guarda en el registro el tipo, la ruta sin identificadores y el punto del código, sin textos entre comillas.

## Métricas

Los objetivos que se pueden medir hoy con SQL:

```sql
-- Últimas 24 horas, por empresa: entrantes, enviados y fallidos
SELECT c.account_id,
  count(*) FILTER (WHERE m.sender_type = 'customer') AS entrantes,
  count(*) FILTER (WHERE m.sender_type <> 'customer') AS enviados,
  count(*) FILTER (WHERE m.status = 'failed') AS fallidos
FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
WHERE m.created_at > now() - interval '24 hours'
GROUP BY 1 ORDER BY fallidos DESC;

-- Qué hizo la IA
SELECT account_id, coalesce(outcome, 'sin terminar') AS desenlace, error_code, count(*)
FROM public.ai_reply_dispatches WHERE created_at > now() - interval '24 hours'
GROUP BY 1, 2, 3 ORDER BY 1, 4 DESC;

-- Tareas y trabajo pendiente
SELECT jsonb_pretty(public.operations_snapshot());
```

| Objetivo | Meta | Alerta |
|---|---|---|
| Tareas de cada minuto, puntuales | 99 % en menos de 2 minutos | 5 minutos |
| Disponibilidad de `/api/health` | 99,5 % al mes (unas 3 h 20 min) | 3 fallos seguidos |
| Antigüedad del respaldo | Menos de 26 horas | 26 horas |

## Quién hizo qué

`audit_log` guarda quién cambió roles, permisos, invitaciones, propiedad, WhatsApp, IA, anuncios, claves de API y webhooks, y quién borró un chat o exportó datos. De las credenciales consta que cambiaron, nunca su valor. Solo la lee el propietario de la empresa y nadie puede modificarla desde la API.

```sql
SELECT created_at, actor_name, action, target_id, details
FROM public.audit_log WHERE account_id = '<id>' ORDER BY created_at DESC LIMIT 100;
```

Sin autor significa que lo hizo un proceso o alguien con SQL.
