# Arranque y salud

## Qué exige el servidor para arrancar

En producción se detiene, con código 1 y nombrando lo que falta, si alguna de estas variables está vacía o conserva el valor de ejemplo:

| Variable | Además |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Debe ser una dirección. Vale si solo se definió al construir |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vale si solo se definió al construir |
| `SUPABASE_SERVICE_ROLE_KEY` | — |
| `ENCRYPTION_KEY` | 64 caracteres hexadecimales y que no sea una de las publicadas como ejemplo |

Solo avisa, con `startup.env` en el registro, si falta `AUTOMATION_CRON_SECRET` (no corre ninguna tarea programada), `META_APP_SECRET` (solo reciben mensajes las empresas con su propia app de Meta) o una parte de las variables de avisos del navegador o del servidor TURN.

`next build` no necesita ningún secreto.

## Antes de desplegar la primera versión con esta comprobación

La versión que corre hoy arranca aunque falten. En la terminal del contenedor actual, esto dice si la nueva arrancará, sin mostrar ningún valor:

```bash
node -e '
const e=process.env,h=require("crypto").createHash("sha256").update((e.ENCRYPTION_KEY||"").toLowerCase()).digest("hex").slice(0,8);
for(const n of ["NEXT_PUBLIC_SUPABASE_URL","NEXT_PUBLIC_SUPABASE_ANON_KEY","SUPABASE_SERVICE_ROLE_KEY","META_APP_SECRET","AUTOMATION_CRON_SECRET"])console.log(n,e[n]?"ok":"FALTA");
console.log("ENCRYPTION_KEY",!/^[0-9a-f]{64}$/i.test(e.ENCRYPTION_KEY||"")?"NO VALIDA":["2a8abfa8","96edf845","60e05bd1"].includes(h)?"ES PUBLICA: rotar":"ok")'
```

**Si la clave es pública**, hay que cambiarla antes de desplegar. Las credenciales guardadas con la anterior dejan de poder leerse: cada empresa vuelve a guardar WhatsApp, la IA y los anuncios. Hacerlo en un momento tranquilo, con las instalaciones que compartan la base a la vez.

## Comprobaciones

| Ruta | Para quién | 503 cuando |
|---|---|---|
| `/api/health` | Coolify: ¿esta versión puede recibir tráfico? | La base no responde en 5 s, o falta una migración que el código necesita |
| `/api/health/live` | ¿El proceso responde? No mira la base | Nunca |
| `/api/health/operations` | Un vigilante externo: ¿hay algo que atender? | Una tarea se detuvo o falla, una cola no avanza, o hay errores recientes |

Sin credenciales solo devuelven un estado. Con el encabezado `x-cron-secret` añaden versión de esquema, tareas, avisos y alertas:

```bash
curl -s -H "x-cron-secret: $AUTOMATION_CRON_SECRET" https://<tu-dominio>/api/health
```

La versión de esquema esperada sale de los archivos de `supabase/migrations/` que lleva la propia versión, así que no hay ningún número que actualizar. Las que se aplican después de desplegar (072, 074 y 082) se avisan sin bloquear.

Una tarea detenida no cambia `/api/health`: reiniciar el servidor no la arreglaría.

**Si la base se cae con la aplicación en marcha**, `/api/health` pasa a 503 y el proxy puede dejar de enviarle tráfico hasta que vuelva. Meta reintenta los mensajes que no reciben un 200. Quien prefiera no retirarlo puede usar `/api/health/live`, a cambio de no detener un despliegue al que le falta una migración.
