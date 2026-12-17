# Glosario y reglas de los textos

Los tres idiomas (`messages/es.json`, `en.json`, `ko.json`) llevan las mismas
claves y los mismos parámetros; `src/i18n/messages.test.ts` lo exige. Una
pantalla nueva añade sus claves en los tres a la vez.

## Reglas

- **Trato:** tuteo («Haz», «Elige», «Puedes»). Nunca voseo («Tocá», «Creá»).
- **Fechas y dinero:** con `useFormatter` / `useLocale` o `formatCurrency`;
  nunca `'en-US'` fijo en un componente. Horas y días van con la zona del
  negocio (`src/lib/i18n/time-zone.ts`), no con la del servidor ni el navegador.
- **Errores:** se traducen por código o por estado HTTP con `statusErrorKey`,
  `authErrorKey` y `dbErrorKey` (`src/lib/i18n/errors.ts`), que devuelven una
  clave de `Ui.errors`. No se muestra `error.message` de la base de datos, del
  proveedor de acceso ni del servidor; lo que dijo Meta sin frase propia se
  cita como suyo.
- **Literales:** ningún texto visible, `aria-label`, `title`, `placeholder` ni
  aviso va escrito en el componente.
- **Marcas y nombres propios** (WhatsApp, Meta, Google Ads, Playground de IA…)
  no se traducen.

## Términos (es · en · ko)

| Concepto | es | en | ko |
|---|---|---|---|
| Persona que usa la cuenta | miembro (rol: Agente, Administrador…) | member | 멤버 / 팀원 |
| La organización | empresa («cuenta» solo en inicio de sesión y facturación) | workspace | 워크스페이스 / 계정 |
| Ficha de una persona que escribe | contacto | contact | 연락처 |
| Conversación en la bandeja | conversación | conversation | 대화 |
| Envío masivo | difusión | broadcast | 브로드캐스트 |
| Anuncios y su gasto | campaña | campaign | 캠페인 |
| Oportunidad de venta | negocio | deal | 거래 |
| Etapas de ventas | embudo | pipeline | 파이프라인 |
| Mensaje aprobado por Meta | plantilla | template | 템플릿 |
| Etiqueta de contacto | etiqueta | tag | 태그 |
| Secuencia automática | automatización | automation | 자동화 |
| Quien vende | vendedor (solo en Embudos), no «agente» | salesperson | 영업 담당자 |
| Quien atiende | agente (rol) | agent | 상담원 |

«Agente» es solo el rol de atención. Para hablar de cualquier persona del
equipo, «miembro». No se usan «compañero» ni «usuario» para lo mismo.
