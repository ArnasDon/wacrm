# Llamadas de WhatsApp

## Cómo funciona

| Momento | Comportamiento |
| --- | --- |
| Entra una llamada | Suena al agente asignado si está disponible. Si no responde en 15 segundos, o no hay agente disponible asignado, suena al resto del equipo disponible. |
| Dos personas contestan | La base de datos entrega la llamada a una sola. La otra ve que ya está atendida. |
| Se abre el aviso push | La app consulta el estado real. Si la llamada sigue vigente permite contestar; si no, muestra el resultado. |
| Nadie contesta | Queda una entrada en el historial, una tarea de devolución (30 minutos laborales, para el agente asignado o la cola) y un aviso. Si el chat no tiene una pausa protegida ni un responsable, la IA escribe una vez por WhatsApp. |
| Llamada saliente | Se consulta el permiso en Meta justo antes de marcar. El micrófono se abre solo cuando el cliente contesta. |
| Transcripción | Requiere el ajuste activo, una autorización vigente del contacto y que el agente no la omita. Si algo falta, la llamada sigue sin transcribir. |

Meta informa `COMPLETED` también en llamadas que nadie contestó. WACRM considera atendida una llamada solo si tiene duración o una conexión confirmada.

## Configuración

1. En Meta, habilita Calling en el número y suscribe el campo `calls` del webhook.
2. Define `WACRM_CALL_PILOT_ACCOUNT_ID` y `WACRM_CALL_PILOT_PHONE_NUMBER_ID` con la empresa y la línea del piloto. Mientras existan, ninguna otra empresa puede activar las funciones nuevas.
3. Programa cada minuto un `POST` a `/api/calls/cron` con el encabezado `x-cron-secret`.
4. En **Configuración → Llamadas**, revisa zona horaria y horario, y activa la distribución por turnos. Las salientes y la transcripción se activan por separado.
5. Si los agentes trabajan detrás de redes restrictivas, configura un servidor TURN (`CALL_TURN_URL`, `CALL_TURN_SHARED_SECRET`).

El proceso que recibe la llamada controla los 15 segundos. El programador de cada minuto recupera las llamadas si ese proceso se reinicia, por lo que en ese caso la escalada puede tardar más. Los turnos no cruzan la medianoche.

## Pruebas automatizadas

```sh
pnpm exec vitest run src/lib/calls src/lib/whatsapp src/app/api/calls
```

```sh
psql "$E2E_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/calls.sql
```

```sh
pnpm exec playwright test e2e/calls.spec.ts --project=desktop-chromium
```

La prueba de navegador usa la aplicación, la base de datos y WebRTC reales. Un segundo navegador hace de teléfono del cliente. Solo se sustituye Meta.

## Prueba piloto con Meta (requiere autorización)

Si hay varias cuentas con el mismo nombre, confirma por su identificador (`<ID-CUENTA-PILOTO>`) y que la línea vinculada es la correcta antes de activar nada. Usa un interlocutor autorizado y empieza sin transcripción.

| # | Prueba | Resultado esperado | Resultado |
| --- | --- | --- | --- |
| 1 | Llamar y contestar desde escritorio | Audio en ambos sentidos, historial con duración | Pendiente |
| 2 | Dos agentes contestan a la vez | Solo uno obtiene la llamada | Pendiente |
| 3 | El agente rechaza | El cliente ve el rechazo, sin tarea | Pendiente |
| 4 | El cliente cuelga antes | Llamada perdida, una tarea | Pendiente |
| 5 | Nadie contesta | Escalada a los 15 s, una tarea, un mensaje | Pendiente |
| 6 | Corte de red a mitad | La llamada termina y queda registrada una vez | Pendiente |
| 7 | iPhone bloqueado, abrir el aviso | Contesta si sigue vigente; si no, muestra el resultado | Pendiente |
| 8 | Android bloqueado, abrir el aviso | Igual que en iPhone | Pendiente |
| 9 | Saliente sin permiso y con permiso | Sin permiso no marca; con permiso conecta | Pendiente |
| 10 | Con autorización de transcripción | Aviso en español, texto y resumen en el historial | Pendiente |

## Reversión

Desactiva la distribución, las salientes o la transcripción en **Configuración → Llamadas**. El historial, las tareas y las transcripciones se conservan. Con la distribución desactivada, las llamadas vuelven a sonar a quienes están conectados a la bandeja, como antes.
