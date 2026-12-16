# Experiencia de la app: estado vivo, alineación y movimiento

Implementación del 2026-12-16. No requiere migraciones ni variables nuevas.

## Cómo funciona

| Pieza | Qué hace |
| --- | --- |
| `src/lib/inbox/store.ts` | Bandeja de un usuario en una empresa: conversaciones, mensajes recientes, borradores, filtros y posición. Vive en memoria, por encima de las rutas |
| `src/components/inbox/inbox-data-provider.tsx` | Crea el almacén, lo carga y le aplica los eventos de Realtime. Cambiar de usuario o empresa, cerrar sesión o perder `conversations.read` lo descarta |
| `src/lib/inbox/load-conversations.ts` | Primera página de 100 y luego de 500, por `(last_message_at, id)`. Supera el límite de 1.000 filas de PostgREST |
| `src/hooks/use-list-position.ts` | Monta las filas por bloques de 40 y conserva la posición |
| `src/hooks/use-remembered-state.tsx` | `useState` que recuerda lo último que mostró cada pantalla, por usuario y empresa |
| `src/lib/motion.ts` y el final de `globals.css` | Animaciones |

**Datos privados.** Nada se guarda en disco salvo los filtros, que ya estaban en
`sessionStorage`. El service worker sigue guardando solo archivos estáticos.
Al recargar la página se pide todo de nuevo.

**Actualizaciones.** Tras la primera carga, una reconexión o un cambio de foco
pide solo las conversaciones modificadas desde la última lectura, con un minuto
de solape. Se lee la lista completa si han pasado cinco minutos, al pulsar
**Actualizar** y al salir de Contactos, Embudos, Configuración o Agentes. Los
borrados y las ediciones de contactos de otra persona no dejan rastro en una
lectura parcial: si además se pierde el evento, tardan hasta cinco minutos y un
cambio de foco en verse.

**Lecturas.** La interfaz se desmonta al salir; solo quedan los datos. Estar en
otra pantalla no marca mensajes como leídos. El contrato de
[lectura compartida](inbox-unread-and-mobile.md) no cambia.

**Permisos.** Si la consulta de permisos no obtiene respuesta de red, se
conserva la última respuesta de esa misma identidad. Antes se trataba como
pérdida de acceso y la bandeja se vaciaba al despertar el teléfono sin red. Una
respuesta del servidor que niega el acceso sigue aplicándose al momento, y el
servidor y las políticas de datos comprueban cada operación.

**Movimiento.** Solo `opacity` y `transform`, de 100 a 180 ms, más un destello de
600 ms en la fila que cambió. Con `prefers-reduced-motion` no hay
desplazamientos.

## Medidas

Build de producción local, 523 conversaciones, 390 × 844, Chromium con CPU 4x
más lenta. Supabase local, sin latencia de red: en un teléfono real los tiempos
de antes son mayores.

| | Antes | Después |
| --- | --- | --- |
| Volver a la bandeja | 541 y 667 ms | 78 y 80 ms |
| Lecturas completas de la lista al volver | 2 | 0 |
| Datos transferidos al volver (sin comprimir) | 1.696 a 1.828 KB | 2 a 134 KB |
| Círculos de carga al volver | 1 | 0 |
| Tarea más larga al volver | 268 ms | ninguna de más de 50 ms |
| Abrir Actividad por segunda vez | 141 ms, con círculo | 32 ms, sin círculo |
| Filas montadas al abrir | 524 | 41 |

## Pruebas

```sh
pnpm exec vitest run src/lib/inbox src/components/inbox src/hooks
E2E_PROD=1 pnpm exec playwright test e2e/app-experience.spec.ts
```

Las pruebas de navegador necesitan el Supabase local aislado descrito en
[inbox-unread-and-mobile.md](inbox-unread-and-mobile.md). Nunca usar producción.

## Pendiente en dispositivos reales

- [ ] iPhone con la app instalada: cambiar entre Actividad, Bandeja y Más sin tirones.
- [ ] Android de gama media: igual, y desplazamiento rápido hasta el final de la lista.
- [ ] Bloquear el teléfono unos minutos, volver y comprobar que la bandeja sigue ahí y se actualiza.
- [ ] Teclado abierto en un chat tras la animación de entrada.
