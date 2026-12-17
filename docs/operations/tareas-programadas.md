# Tareas programadas

La aplicación no tiene un programador propio: alguien tiene que llamar a estas rutas. Sin ellas se detienen las esperas, los chats pospuestos, las llamadas perdidas, los resúmenes y la cola de mensajes, aunque la web siga cargando.

Todas usan el mismo encabezado, `x-cron-secret`, con el valor de `AUTOMATION_CRON_SECRET`. Horas en UTC.

| Ruta | Cuándo | Qué hace |
|---|---|---|
| `GET /api/jobs/cron` | `* * * * *` | Termina lo que quedó en la cola tras un reinicio, los reintentos y los trabajos con fecha |
| `GET /api/automations/cron` | `* * * * *` | Reanuda los pasos «esperar» y reabre los chats pospuestos |
| `POST /api/calls/cron` | `* * * * *` | Escala llamadas, cierra las perdidas y transcribe |
| `GET /api/ai/summary/cron` | `* * * * *` | Genera resúmenes y completa la base de conocimiento |
| `GET /api/flows/cron` | `*/5 * * * *` | Caduca los flujos que el cliente abandonó. **No es opcional**: sin ella, un mensaje de días después se toma como respuesta a un menú antiguo |
| `GET /api/ads/sync` | `0 9 * * *` | Trae campañas y gasto de Meta y atribuye los contactos |
| `GET /api/maintenance/cron` | `30 8 * * *` | Borra registros técnicos que pasaron su plazo ([retención](retencion.md)) |
| `GET /api/backup/cron` | `0 6 * * *` | **No la programes aquí.** La llama el respaldo cuando termina bien ([respaldo](respaldo.md)) |

La lista que usa la aplicación para vigilarlas está en `src/lib/observability/crons.ts`; una prueba comprueba que coincide con esta.

## En Coolify

En el servicio, **Scheduled Tasks → Add**, una por fila. El comando se ejecuta dentro del contenedor y Node ya está instalado:

```bash
node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/flows/cron',{headers:{'x-cron-secret':process.env.AUTOMATION_CRON_SECRET}}).then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)})"
```

Cambia la ruta en cada tarea y, en la de llamadas, añade `method:'POST'` junto a `headers`. También sirve cualquier programador que llame a la dirección pública.

El flujo `.github/workflows/ads-sync.yml` queda como respaldo y botón manual. Repetir la sincronización el mismo día no duplica nada.

## Qué responden

| Código | Significado |
|---|---|
| 200 | Todo fue bien. El cuerpo trae los recuentos |
| 500 | Falló al menos un trabajo, o la tarea entera |
| 401 | El secreto no coincide |
| 503 | El servidor no tiene `AUTOMATION_CRON_SECRET` |

**No configures reintentos inmediatos ante un 500.** La siguiente pasada ya los hace, y los trabajos que fallan tienen su propia espera.

## Si una se detiene

Cada ejecución deja un latido en `cron_heartbeats`:

```sql
SELECT name, last_run_at, last_ok_at, consecutive_failures, processed, failed
FROM public.cron_heartbeats ORDER BY last_run_at;
```

A los 5 minutos sin latido de una tarea de cada minuto, el servidor escribe `operations.alert` en el registro y `/api/health/operations` pasa a 503. Cómo recibir el aviso: [observabilidad](observabilidad.md).
