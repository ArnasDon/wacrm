# Avatares e marca

O Modo Assistente tem dois personagens, cada um com nome e aparência que a conta escolhe: o **Tom**, assistente da equipe (padrão: balão índigo), e o **agente de atendimento**, a IA que responde os clientes (padrão: "Atendimento", quadrado verde com olhos felizes; migração 9012). Os dois ficam no pé da barra lateral. O nome do agente aparece só para a equipe.

A **marca** é o logo "tom CRM" do Antonio, vetorizado por `scripts/aglabs/brand/trace_logo.py`: os originais ficam em `public/brand/` (normal e adesivo) e o logo do app em `src/aglabs/brand.ts`, com as letras na cor do texto (claro e escuro) e o balão no índigo do logo. O tema de cor padrão é o "Índigo" (`src/aglabs/brand.css`); os outros temas do upstream continuam em Configurações → Aparência.

## Avatar

O Tom usa a geometria e a pelúcia da [bloub](https://github.com/NorbertBodziony/bloub) (MIT), a mesma base do avatar do OpenBot. O balão de mensagem vem do exemplo "chat" do [open-bot-avatar](https://github.com/DominikScholz/open-bot-avatar) (MIT).

- **Plano**: o contorno da forma numa cor sólida, com os olhos recortados.
- **Pelúcia**: o corpo é uma foto de feltro em cinza (`public/aglabs/plush/<forma>.webp`, 384 px, ~15 KB), tingida por um filtro SVG (`feComponentTransfer`) com a mesma rampa de cor da bloub (`src/aglabs/assistant/plush.ts`). Trocar a cor só troca números do filtro: nada é recarregado nem repintado, então não pisca. O avatar só aparece quando a imagem está decodificada, nunca mostra o Plano antes. Os olhos são um patim de feltro (`pad-x.webp`, `pad-y.webp`) montado em fatias sobre cada olho, sem esticar.
- **Bordas**: os corpos da bloub passam por `scripts/aglabs/avatar/bodies.py`, que tira os fios soltos longe do corpo e dá à franja o tom do corpo, para a borda ficar macia sem halo claro.
- **Olhos**: 12 estilos. Quatro que eram quase iguais a outros (neutro, orgulhoso, bravo, assustado) viraram a pose de hover do gêmeo: no hover, depois de 1 s, os olhos mudam de ângulo para essa pose. Os estilos sem pose piscam. Enquanto o Tom pensa, os olhos olham em volta; enquanto trabalha, piscam de vez em quando. Nada se move com "reduzir movimento".

Só o corpo da forma escolhida é baixado (o estúdio baixa todos de uma vez). As licenças estão em `public/aglabs/plush/LICENSE-bloub.txt`.

## Gerar de novo

`src/aglabs/assistant/avatar-data.ts` é gerado; não edite à mão.

1. Clone a bloub, salve o script abaixo como `tools/aglabs/export.ts` e rode `MIX=1 npx jiti tools/aglabs/export.ts > bloub.json` (`MIX=1` centraliza o olhar, como no OpenBot).
2. `python3 scripts/aglabs/avatar/avatar_data.py bloub.json src/aglabs/assistant/avatar-data.ts` (inclui o balão e as poses de hover).
3. Balão: renderize o exemplo `chat` do open-bot-avatar com o material `fluffy`, de frente (`view` = −`BASE_YAW`/−`BASE_PITCH`), `depth` 9, cinza `#8c8c8c`, sem olhos, e salve o PNG e o enquadramento (`cx`, `cy`, `radius`) que o material devolve.
4. `uv run --with numpy --with pillow --with scipy python scripts/aglabs/avatar/bodies.py <bloub>/src/plush/assets balao.png balao.json public/aglabs/plush`. Patins: `magick src/plush/assets/<patim>.webp -resize 33% ...`.

```ts
import { BotEngine } from '../../src/bot/engine.js'
import { SHAPES } from '../../src/bot/skins.js'
import { EXPRESSIONS } from '../../src/bot/expressions.js'
import { matrice } from '../peluche/geometrie.js'
import { GENERIC_PAD } from '../../src/plush/catalogue.js'

const R = 100
const r2 = (n: number) => Math.round(n * 100) / 100
const r3 = (n: number) => Math.round(n * 1000) / 1000
function still(radii: number[], expr: any) {
  const e = new BotEngine(R, 'idle', radii, expr)
  // no drift, no blink: the face exactly as designed
  e.setLook({ yaw: Number(process.env.YAW ?? 0), pitch: Number(process.env.PITCH ?? 0), mix: Number(process.env.MIX ?? 0), spin: 0, wander: 0, blink: 0 }, 0, 0)
  return e.sample(3)
}
const shapes: Record<string, string> = {}
for (const s of SHAPES) shapes[s.id] = still(s.radii, null).bodyPath.replace(/(\d+\.\d{2})\d+/g, '$1')
const faces: Record<string, Record<string, unknown>> = {}
for (const s of SHAPES) {
  faces[s.id] = {}
  for (const x of EXPRESSIONS) {
    const f = still(s.radii, x)
    faces[s.id][x.id] = f.eyes.map((e) => {
      const m = matrice(e.matrix).map((v, i) => (i < 4 ? r3(v) : r2(v)))
      return { w: r2(e.w), h: r2(e.h), m, open: r3(e.open), rest: r3((e as any).rest ?? 1) }
    })
  }
}
console.log(JSON.stringify({ shapes, faces, pad: { kw: GENERIC_PAD.kw, kh: GENERIC_PAD.kh } }))
```
