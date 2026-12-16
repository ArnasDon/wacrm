# Supervisor y permisos por empresa

La sección **Configuración → Permisos por rol** está disponible para propietarios y administradores. Cada cambio se aplica a una sola empresa y un solo rol. **Predeterminado** elimina la personalización y recupera el valor inicial de esa acción. El propietario conserva la capacidad de administrar su empresa. El supervisor puede revisar la actividad de todos los agentes de su empresa y acceder a un equipo de solo lectura. La delegación de gestión permite invitar y gestionar roles inferiores al del supervisor o administrador autorizado.

Las invitaciones y la modificación de roles admiten Supervisor. La creación directa de cuentas con contraseña, la transferencia de propiedad, las claves de API, las credenciales de WhatsApp y la configuración de integraciones mantienen sus controles de propietario. Las rutas operativas de WhatsApp comprueban los permisos de la acción y usan la credencial en el servidor. La conexión de la línea que muestra la bandeja proviene de un RPC que devuelve únicamente su estado.

## Verificación

- Aplicar `060_supervisor_role.sql` y `061_workspace_permissions.sql` en transacciones separadas. PostgreSQL requiere confirmar la incorporación de un valor de enum antes de usarlo.
- Ejecutar `supabase/tests/workspace_permissions.sql` con `psql -v ON_ERROR_STOP=1` y un rol local autorizado para administrar el esquema `realtime`. La prueba crea dos empresas temporalmente, comprueba las conversaciones de dos agentes, el aislamiento de credenciales y la revocación en RLS, RPC y en la selección de actualizaciones de Supabase Realtime. El resultado se revierte al terminar.
- Ejecutar `pnpm exec vitest run src/lib/auth src/app/api/whatsapp src/app/api/contacts`. La prueba de envío confirma un 403 antes de enviar a Meta cuando se revoca la escritura de conversaciones del supervisor.
- Al verificar un navegador, mantener abierta la sesión del supervisor y cambiar el rol desde otra sesión. La base de datos y las APIs consultan el permiso vigente en cada operación. La interfaz vuelve a leer los permisos al abrir la pestaña o en el siguiente intervalo de 20 segundos.

## Recuperación

Para revertir una personalización, restablecerla desde el panel. Para retirar el rol, cambiar miembros e invitaciones pendientes con ese rol antes de volver a una versión de la aplicación que no reconozca Supervisor. La migración amplía el enum y conserva todas las filas históricas.

Una reversión de la imagen a una versión anterior a esta entrega debe ensayarse junto con su esquema. La imagen anterior consulta las credenciales de WhatsApp desde la sesión de agente y necesita actualizar esa consulta a la versión vigente o recuperar el esquema anterior en una restauración verificada. Coordinar cualquier recuperación de esquema con el equipo responsable de la base compartida y preservar los cambios posteriores al respaldo.
