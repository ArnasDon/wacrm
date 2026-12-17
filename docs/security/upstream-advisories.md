# Avisos del repositorio original

Este proyecto parte de [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) (MIT) y desde
entonces evoluciona por su cuenta. Los avisos de seguridad y los arreglos que se publican en
el original no llegan solos: este registro dice cuáles se han revisado y qué se hizo.

Ultima revision: 2026-12-16

## Cómo se revisa (cada lunes)

```bash
pnpm audit:upstream
```

El comando consulta la API pública de GitHub, sin clave y sin servicios de pago, y no activa
nada en GitHub. Imprime los avisos del original que no están en la tabla de abajo (o siguen
«sin clasificar») y los commits de seguridad publicados desde la última revisión.

1. Para cada aviso nuevo, añade una fila con su estado. Plazo: 7 días; 48 horas si es crítico.
2. Para cada commit de arreglo, decide si se porta, se descarta o no aplica, y anótalo con el
   motivo en la sección «Arreglos revisados».
3. Cuando termines, `pnpm audit:upstream -- --mark-reviewed` actualiza la fecha.

`pnpm audit:upstream -- --strict` sale con error si queda un aviso sin clasificar. Sirve para
un recordatorio local, por ejemplo con `cron`:

```cron
0 9 * * 1  cd /ruta/al/repo && pnpm audit:upstream -- --strict || echo "Avisos del original sin clasificar"
```

### Estados

| Estado | Significa |
|---|---|
| `cubierto` | El código de este proyecto cumple la regla que el aviso exige; la columna «Dónde» dice con qué prueba |
| `en curso` | El cambio está hecho en la remediación en marcha (PR-1 a PR-5) y pasa a `cubierto` al desplegarse |
| `no aplica` | Este proyecto no tiene el componente afectado |
| `sin clasificar` | Aún no se ha revisado |

## Avisos

| Aviso | Gravedad | Publicado | Estado | Dónde |
|---|---|---|---|---|
| GHSA-fg5p-2qc3-jmxr | crítica | 2026-07-08 | cubierto | Columnas de identidad protegidas desde la migración 034; matriz de aislamiento |
| GHSA-34q7-fv77-625j | alta | 2026-07-08 | cubierto | Rutas de flujos y automatizaciones con rol mínimo |
| GHSA-8jqh-598v-rfxc | alta | 2026-07-08 | en curso | Filtro de destinos de salida (`src/lib/webhooks/ssrf.ts`) |
| GHSA-6fr5-pxw7-r3xw | media | 2026-07-29 | en curso | Filtro de destinos de salida |
| GHSA-xvrq-88hg-44q6 | crítica | 2026-10-07 | en curso | Automatizaciones por empresa, no por autor (`automations.db.test.ts`) |
| GHSA-m4fx-g6pr-hrw8 | alta | 2026-10-07 | en curso | Rol mínimo en plantillas; disparo manual por empresa |
| GHSA-q4p6-pj4g-26xx | alta | 2026-10-07 | en curso | `src/lib/webhooks/ssrf.test.ts` |
| GHSA-m4cp-pqxq-x9f7 | alta | 2026-10-07 | en curso | `src/lib/webhooks/ssrf.test.ts` |
| GHSA-hxp9-37p2-rvxv | alta | 2026-10-07 | cubierto | Campañas exigen rol `admin` |
| GHSA-8wxh-rv3x-hxvm | media | 2026-10-07 | en curso | Páginas con sesión sin caché compartida; el resto, en seguimiento |
| GHSA-338g-rch4-mrjc | alta | 2026-10-07 | en curso | Matriz de aislamiento de Storage |
| GHSA-3xcm-m99v-7h3r | media | 2026-10-07 | cubierto | Migración 052 |
| GHSA-6mf9-c9mq-wfqg | alta | 2026-12-09 | no aplica | No existe el proveedor con dirección configurable |
| GHSA-4439-gv39-j8j4 | media | 2026-12-09 | en curso | Salida por una dirección verificada (`src/lib/webhooks/ssrf.ts`) |
| GHSA-6973-vm7g-q73q | media | 2026-12-09 | en curso | Referencias entre empresas (migración 073) |
| GHSA-55h5-x4x5-4gqc | alta | 2026-12-09 | en curso | Matriz de aislamiento de Storage |
| GHSA-p2g2-4m92-jp6m | alta | 2026-12-09 | en curso | Escritura de identidad solo por el servidor (migración 074) |

## Arreglos revisados

Un arreglo del original puede traer SQL con un número que aquí ya significa otra cosa (hay
más de 30 números de migración con contenido distinto desde la 037). Al portar uno, se escribe
una migración nueva con el siguiente número de este proyecto; no se copia el archivo.

| Commit del original | Decisión | Motivo |
|---|---|---|
| `a3b2e57`, `cc3fa21`, `bea6377`, `f2ce3e0` | revisados | Arreglos de automatizaciones, campañas y envío; aquí se resuelven con código propio, no con el commit original |

## Plan si un aviso es crítico

1. Clasifícalo el mismo día: ¿afecta a este proyecto?
2. Si afecta, abre una incidencia privada (ver [SECURITY.md](../../.github/SECURITY.md)) y trabaja
   el arreglo en una rama sin publicarla hasta tenerlo.
3. Despliega, pasa la fila a `cubierto` con su prueba y registra la fecha.
