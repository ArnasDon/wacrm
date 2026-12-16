# Continuidad comercial y aprendizaje de WACRM

## Configuración

- El propietario configura el proveedor y las credenciales en **Agentes de IA → Configuración**. El administrador configura el comportamiento del asistente por empresa.
- Los equipos nuevos parten con 50 respuestas automáticas, renovación tras 24 horas de inactividad, reactivación de pausas recuperables y 180 días de memoria comercial. Las empresas existentes conservan el límite que tenían guardado. El administrador puede cambiarlo u optar por respuestas ilimitadas.
- La política del asistente limita las respuestas a recopilar solicitudes y correcciones de cotización. Se aplica también sobre instrucciones antiguas que indiquen derivar al cerrar una solicitud. Los responsables validan condiciones comerciales y gestionan embudo y seguimiento. Las automatizaciones originadas por mensajes en cuentas con respuestas de IA activas también omiten la creación y asignación de oportunidades.
- El equipo puede tomar el control, pausar por inactividad o entregar de nuevo el chat al asistente. Las pausas médicas, los reclamos, las solicitudes de un agente, las intervenciones manuales y las pausas antiguas requieren revisión humana. Las asignaciones humanas prevalecen sobre la reactivación.
- Para proponer conocimiento, abre un chat de una empresa con respuestas automáticas y usa **Proponer aprendizaje**. Revisa las propuestas en **Agentes de IA → Configuración**. Una aprobación publica el texto revisado y lo incorpora al índice léxico en la misma transacción.
- Los datos vigentes se pueden consultar en **Memoria comercial** dentro de la ficha del contacto. Los permisos de la empresa determinan quién puede editarlos. El cron existente de resúmenes purga hasta 500 datos vencidos por ejecución. El acceso para el asistente vence aunque el cron esté detenido.

## Instrucciones de la cuenta piloto

La aplicación ya anula en todas las empresas las órdenes de derivar o callar tras el cierre comercial, aunque sigan escritas. Conviene ajustar también el texto guardado para que no se contradiga. En **Agentes de IA → Configuración**, revisa las instrucciones de la cuenta piloto (`<ID-CUENTA-PILOTO>`):

1. Elimina las frases que ordenan transferir, dejar de responder o empezar de nuevo después de cerrar un pedido.
2. Elimina los precios, descuentos, plazos de entrega y enlaces a catálogos.
3. Añade este texto, adaptado al catálogo de la empresa:

> Reúne los datos de la solicitud: producto, cantidad, ciudad y nombre. Confirma que los anotaste, sin afirmar precio, stock ni fecha de entrega. Si el cliente escribe de nuevo y cambia algo, reconoce el cambio y actualiza solo ese dato. No vuelvas a pedir lo que ya te dio. Una persona del equipo validará la cotización.

Guarda una copia del texto anterior antes de cambiarlo. Este cambio se hace en producción y requiere autorización.

## Verificación

| Fase | Escenario | Verificación local |
| --- | --- | --- |
| 3 | Cierre y cambio de cinco a siete unidades | Prueba unitaria con historial y prueba SQL de reapertura, historial y embudo intactos |
| 3 | Pausa médica, 50 respuestas y renovación | Pruebas SQL de pausa protegida, reintento por llamada perdida, aviso, cupo e inactividad |
| 3 | Reintentos y mensajes próximos | Pruebas SQL de evento duplicado y resultado obsoleto, junto con verificación unitaria de envío |
| 6 | Propone, revisa y aprueba o rechaza | Pruebas SQL de publicación única en la cuenta de origen y conocimiento activo aislado |
| 6 | Memoria en dos cuentas, expiración y borrado | Pruebas SQL con el mismo contacto en dos empresas y pruebas unitarias de datos excluidos |
| 6 | Acceso a credenciales de IA | Prueba SQL de privilegios de columna y prueba unitaria de rechazo al administrador |

```sh
pnpm test src/lib/ai src/app/api/ai src/components/inbox/contact-sidebar.test.tsx
psql -v ON_ERROR_STOP=1 -f supabase/tests/ai_continuity_and_learning.sql
```

Ejecuta la prueba SQL con el entorno aislado ya migrado. La transacción revierte sus datos de prueba. La comprobación de una conversación y entrega reales de la cuenta piloto requiere las autorizaciones de la ejecución y un destinatario de prueba.

## Reversión

Desactiva la respuesta automática en la empresa afectada desde Configuración. Conserva las nuevas tablas para mantener auditoría, memoria y revisiones. Filtra cualquier envío retrospectivo en la bandeja de atención durante el incidente. La versión anterior espera leer credenciales cifradas desde el cliente Supabase en algunas rutas servidor. Si es indispensable volver a ese artefacto, valida primero el acceso a esas rutas sobre una copia aislada y considera desactivar temporalmente la integración de IA para conservar la restricción de credenciales.
