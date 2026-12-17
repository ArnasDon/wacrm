# WACRM Next · Matriz de aceptación

Estado al 16 de diciembre de 2026, rama `codex/wacrm-next`, base `c0fbc4a`.
Nada está desplegado. No se ha usado la API real de Meta ni de OpenAI.

- **Local**: comprobado con la aplicación, la base de datos y el navegador reales. Los proveedores externos se sustituyen.
- **Pendiente**: necesita autorización, acceso o un dispositivo.

| Fase | Criterio | Local | Pendiente |
| --- | --- | --- | --- |
| 1 | Audio en ambos sentidos | `e2e/calls.spec.ts` mide el sonido en los dos extremos | Llamada real con Meta |
| 1 | Dos agentes contestan, uno obtiene la llamada | `e2e/calls.spec.ts`, más de 30 repeticiones | Llamada real |
| 1 | Rechazo, abandono, corte, registro único | `supabase/tests/calls.sql`, pruebas unitarias y de navegador | Llamada real y corte de red |
| 1 | Línea de la cuenta piloto y eventos en Meta | | Confirmar la cuenta `<ID-CUENTA-PILOTO>`, su número y la suscripción a `calls` |
| 2 | Dos empresas, roles distintos, revocación en API, exportación y tiempo real | `e2e/supervisor.spec.ts`, `supabase/tests/workspace_permissions.sql` | |
| 3 | Cinco unidades que pasan a siete tras el cierre, sin perder contexto | `auto-reply.test.ts`, `ai_continuity_and_learning.sql` | Conversación real con el modelo |
| 3 | Pausa médica, límite de 50, renovación a las 24 h, mensajes simultáneos, embudo intacto | Pruebas SQL y unitarias | |
| 4 | Llamada perdida repetida, una sola tarea, vencimiento laboral, sin agentes disponibles | `supabase/tests/calls.sql`, `e2e/calls.spec.ts` | |
| 4 | Escalada a los 15 segundos | Temporizador y navegador, con ventana acortada a 10 s | Llamada real |
| 4 | Salientes con permiso vigente | `e2e/calls.spec.ts`, con y sin permiso | Permiso y llamada reales |
| 5 | Con y sin autorización, revocación, eventos repetidos, texto parcial, fallo de OpenAI | `calls.sql`, `transcription.test.ts` | Que la línea admita transcripción, aviso en español, texto real |
| 5 | Acceso por rol, borrado autorizado, sin audio guardado | `e2e/supervisor.spec.ts`, `calls.sql` | |
| 6 | Propuesta pendiente sin uso, misma persona en dos cuentas, dato borrado o caducado | `ai_continuity_and_learning.sql` | |
| 7 | Todas las vistas de la referencia, claro y oscuro, escritorio conservado | Comparación visual y `e2e/inbox-pwa.spec.ts` en Chromium y WebKit | |
| 7 | Audio enviado y cancelado, cámara, adjuntos, posponer, aviso de llamada vigente o terminada | `e2e/inbox-pwa.spec.ts`, `e2e/calls.spec.ts` | iPhone y Android físicos |
| 7 | Instalación, push con pantalla bloqueada, teclado, cambio de cuenta | Manifiesto, baja del dispositivo y tamaño de pantalla simulados | iPhone y Android físicos |
| Despliegue | Instalación, actualización desde la 058, puente y vuelta atrás | `scripts/deploy/prove-wacrm-next.sh` | Respaldo real restaurado, editor de Supabase Cloud |

## Verificación independiente antes del commit

- Vitest pasó las 1.267 pruebas. TypeScript y el build de producción pasaron. ESLint terminó con 0 errores y 38 avisos.
- Playwright contra el build de producción registró 176 pruebas aprobadas, 19 omitidas y un fallo en la primera pasada. Las cinco pruebas de llamadas pasaron en Chromium con un micrófono simulado. Las mismas se omitieron en WebKit.
- La prueba que reconstruye el estado previo a la migración 054 entró en un interbloqueo al eliminar triggers de `public.messages` mientras Realtime leía el WAL. Pasó en las diez repeticiones aisladas en Chromium.
- El ensayo en Supabase local pasó la instalación desde cero, la actualización desde la 058, la convivencia con la versión anterior, el cierre del puente y la reversión. En producción siguen pendientes la confirmación de la revisión, el respaldo restaurado y las pruebas con proveedores y teléfonos reales.

## Límites conocidos

- Supabase Realtime descarta eventos por encima de su límite por segundo. La app busca además cada 5 segundos una llamada en curso, así que en ese caso puede sonar unos segundos más tarde.
- Los turnos no cruzan la medianoche.
- La escalada a los 15 segundos depende del proceso que recibió la llamada. Si se reinicia en ese instante, la recupera el programador de cada minuto.
- Una respuesta manual sin **Tomar control** no pausa la IA, igual que hoy.
- El filtro de precios y compromisos es una segunda barrera por patrones. La primera son las instrucciones del modelo.
- El texto de algunos avisos antiguos («Someone assigned you…») sigue en inglés.

## Documentos

- [Llamadas y prueba piloto](calls.md)
- [Supervisor y permisos](workspace-permissions.md)
- [Continuidad, aprendizaje y memoria](wacrm-ai-continuity-and-learning.md)
- [Despliegue y reversión](../deploy/wacrm-next.md)
