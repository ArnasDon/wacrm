# Plazos de conservación

`/api/maintenance/cron` borra cada día lo que pasó su plazo y deja en el registro cuántas filas de cada tipo (`retention.purged`).

| Qué | Plazo | Qué se hace |
|---|---|---|
| Mensajes, contactos, negocios, notas | Sin límite | Nunca se tocan |
| Historial de automatizaciones y esperas terminadas | 90 días | Se borran. Una espera en curso conserva su historial |
| Pasos de los flujos | 90 días | Se borran |
| Datos que el cliente escribió en un flujo | 90 días tras terminar | Se vacían; la ejecución queda para las cifras |
| Avisos de la campana | 90 días | Se borran, leídos o no |
| Decisiones y pausas de la IA | 90 días | Se borran |
| Datos técnicos de conexión de una llamada | 90 días | Se vacían; la llamada queda en el historial |
| Estados de mensajes que aún no existen | 1 día | Se borran |
| Cola de trabajos | 7 días los hechos, 30 los fallidos | Se borran |
| Consumo de IA | 13 meses | Se borra. No contiene texto de clientes |
| Registro de auditoría | 2 años | Se borra |
| Memoria comercial de la IA | La que fije cada empresa | La borra la tarea de resúmenes |

Las transcripciones y los resúmenes no tienen plazo todavía.

**Cambiar un plazo:** en una migración nueva, redefinir `purge_technical_records`. Lo borrado solo se recupera de un respaldo.

**Tras restaurar un respaldo**, repetir las supresiones que hayan pedido los clientes desde la fecha de la copia: vuelven con ella.
