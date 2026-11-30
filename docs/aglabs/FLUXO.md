# Fluxo de trabalho

## Branches

| Branch | Uso |
|---|---|
| `main` | Produto da AG LABS. Sempre implantável; só recebe PR com CI verde. |
| `feat/<issue>-<resumo>` | Funcionalidade nova. Ex.: `feat/12-evolution-webhook` |
| `fix/<issue>-<resumo>` | Correção |
| `chore/…`, `docs/…` | Manutenção e documentação |
| `sync/upstream-AAAA-MM-DD` | Atualização vinda do ArnasDon/wacrm |

Remotos: `origin` = este fork; `upstream` = `https://github.com/ArnasDon/wacrm.git`.

## Issues

- Toda tarefa nasce como issue, com **uma label `tipo:`**, **uma label `area:`** e o **marco** (M0–M3).
- Trabalho grande vira **épico** (label `epico`) com uma lista das issues filhas.
- A issue diz o *porquê* e o *critério de pronto*. O *como* fica no PR.
- Quem pegar a issue se atribui a ela antes de começar, para dois agentes não fazerem a mesma coisa.

## Pull requests

- Um PR resolve uma issue (`Closes #N`). PR pequeno é melhor que PR grande.
- Título no padrão Conventional Commits, em português: `feat(evolution): recebe mensagens pelo webhook`.
- Merge **squash**; a branch é apagada automaticamente. Exceção: PRs `sync/upstream-…` usam **merge commit**, senão o Git perde a referência do que já veio do upstream e os conflitos se repetem.
- Antes de pedir merge: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- A `main` exige o check **Lint, typecheck, test, build** (workflow `CI`) verde para aceitar o merge.
- Mudança de banco = migração nova em `supabase/migrations/` com prefixo `9xxx_aglabs_…` (ex.: `9001_aglabs_whatsapp_provider.sql`), longe da numeração de três dígitos do upstream, para nunca colidir.

## Sincronização com o upstream

O upstream anda rápido (vários PRs por semana). Atualizamos **toda semana**, pouco de cada vez.

A rotina **Sincronizar wacrm com upstream**, no Rakazo (bot Chief), roda toda segunda às 08:00 (Brasília) e segue os passos abaixo:

- sem novidade no upstream ou com um PR `upstream` ainda aberto: não faz nada;
- merge limpo: abre o PR `sync/upstream-AAAA-MM-DD` com a label `upstream`; o CI roda normalmente e, verde, o PR é mesclado com **merge commit**;
- conflito: resolve preservando as mudanças marcadas `AG LABS:` e as do upstream; se a resolução mudar comportamento visível, deixa o PR aberto e avisa o dono.

Passos:

```bash
git fetch upstream
git checkout -b sync/upstream-$(date +%F) origin/main
git merge upstream/main          # merge, não rebase: preserva o histórico publicado
npm ci && npm run typecheck && npm test
git push -u origin HEAD && gh pr create --label upstream
```

Conflitos aparecem só onde os dois lados mexeram na mesma linha. Por isso as mudanças em arquivos do upstream são mínimas e marcadas com `// AG LABS:`, fáceis de achar e reaplicar.

Migrações do upstream entram normalmente; as nossas usam a faixa `9xxx_aglabs_` e nunca editam migrações existentes. Como as nossas ficam sempre depois, uma migração nova do upstream chega "antes" da última aplicada: no banco existente, aplique com `supabase db push --include-all`.
