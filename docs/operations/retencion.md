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

## Transcripciones privadas

Aplicar `docs/deploy/private-call-archive.sql` antes del código. Comprobar que todas las columnas finales sean verdaderas. En Configuración → Llamadas, el propietario habilita la línea conectada. Desactivar ahí mismo para detener nuevas solicitudes. Mantener el archivo y el control de acceso al revertir.

Solo se solicitan en llamadas entrantes con autorización vigente, finalidad registrada y sin omisión. Meta reproduce el aviso. El trabajo de llamadas recupera el documento por su identificador y comprueba su huella. Revisar los avisos `calls.transcript` de demora, reintento, texto parcial o vencimiento. El original y el texto quedan en Postgres, sin audio ni resumen por IA.

El archivo no caduca al borrar la ficha o la llamada. Se elimina con la empresa o mediante supresión autorizada. Incluirlo en respaldos cifrados y verificar la restauración en una base aislada. Revisar periódicamente si la finalidad justifica conservarlo. Al retirar la autorización cesan las capturas pendientes y futuras. Para una supresión individual verificada, el propietario llama a `DELETE /api/calls/transcript?id=<id de sesión>`. La solicitud se audita. No usar el identificador externo de Meta.

Solo el propietario de la empresa descarga desde Configuración → Exportar. El JSONL completo enlaza cada llamada con su conversación y conserva aparte los documentos sin sesión. La descarga exclusiva permite filtrar por fecha UTC e identificador de conversación. No publicar ni incluir estos archivos en registros.

**Cambiar un plazo:** en una migración nueva, redefinir `purge_technical_records`. Lo borrado solo se recupera de un respaldo.

**Tras restaurar un respaldo**, repetir las supresiones que hayan pedido los clientes desde la fecha de la copia: vuelven con ella.
