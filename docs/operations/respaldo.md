# Respaldo y recuperación

| | Objetivo |
|---|---|
| Pérdida máxima de datos | 24 horas |
| Tiempo para volver a funcionar | 4 horas. **Sin medir:** anotarlo en el primer ensayo |

Bajar de 24 horas exige la recuperación a un punto en el tiempo de Supabase, que es de pago.

## Qué hay que guardar

| Qué | Dónde está | Si falta |
|---|---|---|
| Base de datos, con usuarios | Supabase | Se pierde todo |
| Archivos: adjuntos, avatares, logotipos | Supabase Storage | Los chats se ven sin sus archivos. **El volcado de la base no los incluye** |
| `ENCRYPTION_KEY` | Coolify | Las credenciales restauradas no se pueden leer: cada empresa tiene que reconectar |
| Las demás variables de entorno | Coolify | No se puede reconstruir el servidor |

**Las claves, en un gestor de contraseñas**, con dos personas con acceso. Nunca junto a la copia de la base: quien tuviera las dos cosas leería las credenciales de todos.

## Copia diaria

`scripts/deploy/backup.sh` vuelca la base, comprueba que trae las tablas esenciales, la sube, copia los archivos de Storage y, solo si todo salió bien, avisa a la aplicación. Corre en un contenedor aparte, no en el de la aplicación:

```dockerfile
FROM postgres:17
RUN apt-get update && apt-get install -y --no-install-recommends rclone curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY scripts/deploy/backup.sh /usr/local/bin/wacrm-backup
USER postgres
ENTRYPOINT []
CMD ["sleep", "infinity"]
```

Con una tarea programada a las 06:00 UTC: `flock -n /tmp/backup.lock wacrm-backup`.

Variables, todas en Coolify y solo en ejecución:

```bash
PGHOST=<pooler de sesión>  PGPORT=5432  PGDATABASE=postgres  PGSSLMODE=require
PGUSER=<rol de respaldo>.<ref del proyecto>  PGPASSWORD=…

# Origen: Storage → Settings → S3 Access Keys, en Supabase
RCLONE_CONFIG_ORIGEN_TYPE=s3  RCLONE_CONFIG_ORIGEN_PROVIDER=Other
RCLONE_CONFIG_ORIGEN_ENDPOINT=https://<ref>.storage.supabase.co/storage/v1/s3
RCLONE_CONFIG_ORIGEN_REGION=<región>
RCLONE_CONFIG_ORIGEN_ACCESS_KEY_ID=…  RCLONE_CONFIG_ORIGEN_SECRET_ACCESS_KEY=…
STORAGE_REMOTE=origen:

# Destino: otro proveedor, por ejemplo Cloudflare R2
RCLONE_CONFIG_DESTINO_TYPE=s3  RCLONE_CONFIG_DESTINO_PROVIDER=Cloudflare
RCLONE_CONFIG_DESTINO_ENDPOINT=https://<cuenta>.r2.cloudflarestorage.com
RCLONE_CONFIG_DESTINO_ACCESS_KEY_ID=…  RCLONE_CONFIG_DESTINO_SECRET_ACCESS_KEY=…
BACKUP_REMOTE=destino:<bucket>

HEARTBEAT_URL=https://<tu-dominio>/api/backup/cron
AUTOMATION_CRON_SECRET=…
```

El rol de respaldo solo necesita leer (`pg_read_all_data`, con permiso para saltar RLS). Las claves S3 de Supabase dan acceso a todos los buckets: guardarlas solo aquí.

## Cuánto se conserva

El destino borra por carpeta, con reglas de ciclo de vida del bucket:

| Carpeta | Se guarda | Regla: borrar a los |
|---|---|---|
| `postgres/daily/` | 7 copias diarias | 8 días |
| `postgres/weekly/` | 4, la de cada domingo | 29 días |
| `postgres/monthly/` | 3, la del día 1 | 93 días |
| `storage/` | Los archivos actuales y los borrados | Sin regla |
| `storage-replaced/` | La versión anterior de un archivo cambiado | 93 días |

**Activar el bloqueo de objetos en `postgres/`**, con el mismo plazo. Sin él, quien robe la credencial del respaldo puede borrar las copias.

Los archivos que se borran en la aplicación siguen en `storage/`. Si un cliente pide la supresión, borrarlos también ahí.

Si hoy existe una regla que borra todo a los pocos días, crear las nuevas **antes** de quitarla.

## Alarma

Si el respaldo no avisa en 26 horas, aparece `cron_stopped:backup` ([observabilidad](observabilidad.md)). La vigilancia empieza con el primer aviso: hasta entonces el servidor recuerda una vez al día `never_reported:backup`.

## Ensayo: cada trimestre y tras cambiar el respaldo

Una copia que nadie ha restaurado no cuenta. En un proyecto vacío de Supabase o en el stack desechable de [wacrm-next.md](../deploy/wacrm-next.md#2-respaldo-y-prueba-de-restauración), nunca en producción. Cronometrar desde el primer paso.

1. Descargar la última copia de `postgres/daily/` y comprobarla con `pg_restore --list`.
2. Restaurarla. En el stack desechable, `./scripts/deploy/rehearse-wacrm-next.sh <carpeta>` lo hace y compara los datos; espera los dos volcados que describe esa guía.
3. Copiar los archivos: `rclone copy destino:<bucket>/storage/chat-media <nuevo>:chat-media`, y los demás buckets.
4. Arrancar la aplicación contra esa base, con la `ENCRYPTION_KEY` del gestor de contraseñas y **sin** programar las tareas: no debe escribir a clientes.
5. `/api/health` responde 200.
6. Comprobar a mano:
   - [ ] Un usuario real inicia sesión.
   - [ ] Se abre un chat y se ve un adjunto antiguo.
   - [ ] Ajustes → WhatsApp muestra la línea sin error de descifrado.
   - [ ] Un usuario de otra empresa no ve nada de esta.
7. Anotar el resultado y borrar la copia y el entorno.

| Fecha | Copia usada | Duración | Resultado | Quién |
|---|---|---|---|---|
| | | | | |

## Recuperar una sola empresa

La restauración completa devuelve a **todas** las empresas, y a las instalaciones que compartan la base, a la fecha de la copia. Si el daño es de una:

1. Restaurar la copia en un entorno aislado, como en el ensayo.
2. Extraer sus filas por `account_id`. Las tablas hijas sin esa columna se siguen por su padre: `messages` por `conversation_id`, por ejemplo.
3. Insertarlas en producción en una transacción, primero los padres, con `ON CONFLICT DO NOTHING` para no pisar lo posterior.
4. Comparar recuentos antes de confirmar.

No hay un script para esto: se prepara para cada caso y se ensaya primero contra la copia.
