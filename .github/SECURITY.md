# Política de seguridad

Gracias por revisar la seguridad de este proyecto. *(English: report privately through GitHub
security advisories below; never in a public issue.)*

## Cómo informar de una vulnerabilidad

**No abras una incidencia pública por un problema de seguridad.** Las incidencias públicas las
indexan los buscadores y las ven todos los forks antes de que exista el arreglo.

Informa en privado por un aviso de seguridad de GitHub de este repositorio:
[lrojascode/wacrm](https://github.com/lrojascode/wacrm/security/advisories/new).

Si ese enlace no te deja crear el aviso, abre una incidencia titulada «Contacto de seguridad»
**sin ningún detalle técnico** y se te indicará un canal privado.

Si puedes, incluye:

- Qué ocurre y qué impacto tiene.
- Pasos para reproducirlo o una prueba de concepto mínima.
- El commit o la versión que probaste.
- Si quieres que se te mencione al publicar el aviso (por defecto, con el nombre o usuario que
  indiques; si prefieres anonimato, dilo).

## Qué esperar

- **Acuse de recibo** en 72 horas.
- **Primera valoración** (gravedad, versiones afectadas, mitigación) en una semana.
- **Arreglo y divulgación coordinada** en un plazo acorde con la gravedad. Lo crítico sale en
  cuanto hay parche; lo medio se agrupa con la siguiente versión.

## Alcance

Dentro del alcance:

- Todo lo que está en este repositorio (`lrojascode/wacrm`): webhooks, inicio de sesión, cifrado
  de tokens, políticas RLS, las tareas programadas y la API pública.
- Valores por defecto de lo que se documenta en `docs/`, por ejemplo una guía que deje una
  configuración insegura.

Fuera del alcance:

- Fallos de Supabase, Next.js, Node.js u otras dependencias: repórtalos a sus responsables.
  Se actualizarán las versiones cuando lo avisen.
- Lo que exige un despliegue ya comprometido (por ejemplo, una clave de servicio filtrada), salvo
  que amplíe el daño más allá de esa filtración.
- Ingeniería social, ataques físicos o servicios de terceros que un fork añada después.

## Avisos del proyecto original

Este proyecto parte de [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) (MIT). Sus avisos se
revisan cada semana y su estado está en
[docs/security/upstream-advisories.md](../docs/security/upstream-advisories.md). Un problema del
código heredado se informa aquí, no en el repositorio original, salvo que también lo afecte.

## Puerto seguro

La investigación hecha según esta política está autorizada. No se emprenderán acciones legales
contra quien:

- Haga un esfuerzo de buena fe por evitar destruir datos, violar la privacidad o interrumpir el
  servicio.
- Dé un plazo razonable de respuesta antes de divulgar nada.
- No explote el problema más allá de lo necesario para demostrarlo.
