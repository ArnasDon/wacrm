# WhatsApp por QR Code (Evolution API)

Esta edição do wacrm conecta o WhatsApp de duas formas, escolhidas por conta em **Configurações → WhatsApp**:

| | QR Code (Evolution API) | API oficial da Meta |
|---|---|---|
| Como conecta | Lê um QR Code com o celular da empresa | App na Meta, token e webhook |
| Custo por mensagem | Nenhum | Cobrado pela Meta |
| Janela de 24h | Não existe | Existe (fora dela, só modelo aprovado) |
| Modelos | Prontos ao salvar, sem aprovação | Passam pela análise da Meta |
| Botões e listas | Viram menu numerado (1️⃣ 2️⃣ …) | Botões nativos |
| Risco | O número pode ser bloqueado se mandar em massa para quem não conhece a empresa | Qualidade e limites controlados pela Meta |

A decisão técnica está em [adr/0001](./adr/0001-evolution-api-como-provedor.md).

## 1. O que o servidor precisa

- Uma **Evolution API v2.3.8 ou mais nova** acessível pelo app (pode ser a mesma para vários clientes: cada conta cria a sua instância). Até a v2.3.7 a conexão cai a cada ~50 min (`stream errored out`, `ack class="status"`) e a instância continua `open` e enviando, mas para de receber.
- O app precisa ser acessível pela Evolution, para ela entregar as mensagens recebidas.
- Um **agendador** chamando o app a cada minuto (ver passo 3). Sem ele, disparos, esperas de automação e prazos de fluxo ficam parados.

## 2. Variáveis de ambiente

No `.env.local` (ou nas variáveis do serviço):

```env
EVOLUTION_API_URL=https://evolution.example.com   # sem barra no fim
EVOLUTION_API_KEY=<chave-global-da-evolution>    # AUTHENTICATION_API_KEY da Evolution
META_APP_SECRET=<segredo-da-meta-ou-valor-aleatorio>
AUTOMATION_CRON_SECRET=<segredo-do-agendador>
# EVOLUTION_WEBHOOK_BASE_URL=http://wacrm:3000     # se a Evolution alcança o app por esse endereço
# EVOLUTION_API_TIMEOUT_MS=15000
```

Use o segredo do app da Meta em `META_APP_SECRET` se a instalação também usa a API oficial. Se só usa Evolution, gere esse valor e o segredo do agendador com `openssl rand -hex 32`, um comando para cada segredo. Se usa os dois provedores, gere só o segredo do agendador. A `EVOLUTION_API_KEY` fica no servidor. O CRM gera a chave de cada instância e guarda a chave criptografada no banco.

Sem `EVOLUTION_API_URL` e `EVOLUTION_API_KEY`, a opção QR Code não aparece e o app funciona só com a Meta.

## 3. Agendador (obrigatório)

Nada dentro do container é agendado. A cada minuto, chame com o header `x-cron-secret: <AUTOMATION_CRON_SECRET>`:

| Rota | Para quê |
|---|---|
| `GET /api/automations/cron` | Esperas e passos atrasados das automações |
| `GET /api/flows/cron` | Prazos dos fluxos ("se não responder em X minutos") |
| `GET /api/aglabs/broadcast-queue` | Fila dos disparos pela Evolution |

Qualquer agendador serve (n8n, cron do sistema, um container `curl` em loop). Exemplo mínimo:

```sh
#!/bin/sh
while true; do
  for p in /api/automations/cron /api/flows/cron /api/aglabs/broadcast-queue; do
    curl -s -o /dev/null -m 55 -H "x-cron-secret: $AUTOMATION_CRON_SECRET" "http://wacrm:3000$p"
  done
  sleep 60
done
```

## 4. Banco de dados

Aplique todas as migrações, incluindo as nossas (`9xxx_aglabs_*`):

```sh
supabase db push --include-all
```

## 5. Conectar um número

1. Entre como **administrador** da conta.
2. Abra **Configurações → WhatsApp**, deixe **QR Code** selecionado e clique em **Conectar WhatsApp**.
3. No celular da empresa: WhatsApp → **Aparelhos conectados** → **Conectar um aparelho** → aponte para o código.
4. Em alguns segundos o status muda para **Conectado**.

O app cria a instância na Evolution (`wacrm-<id da conta>`) e configura o webhook sozinho. Não é preciso mexer no painel da Evolution.

Para trocar de número, clique em **Desconectar** e conecte de novo. Para usar a API da Meta, desconecte primeiro.

## 6. Como as funções se comportam

- **Caixa de entrada:** sem janela de 24h. Dá para responder e iniciar conversa a qualquer momento.
- **Mensagens enviadas pelo celular** aparecem na conversa como mensagem do atendente, sem duplicar o que o CRM enviou. Elas não disparam IA, fluxos nem automações, e pausam o fluxo em andamento com aquele contato.
- **Modelos:** ficam prontos assim que são salvos. Ao enviar, o app preenche as variáveis e manda como mensagem comum (mídia do cabeçalho vai como anexo com legenda; botões viram menu numerado).
- **Fluxos com botões ou listas:** saem como menu numerado. O cliente responde com o número ou com o nome da opção, e o fluxo segue como se tivesse tocado no botão.
- **Disparos:** vão para uma fila no servidor. Sai uma mensagem por vez, com pausa aleatória e limite diário. Pode fechar a página. Ajuste em **Configurações → WhatsApp → Ritmo dos disparos** (padrão: 8 a 20 s, 200 por dia).
- **Agente de IA e automações:** funcionam igual à Meta.
- **Não existem** na Evolution e somem da tela: aprovação de modelos, sincronização com a Meta, qualidade e limite do número, aviso de janela de 24h.

## 7. Boas práticas contra bloqueio

- Mande disparos só para quem conhece a empresa e espera a mensagem.
- Comece com limite baixo em número novo (50 a 100 por dia) e aumente aos poucos.
- Mantenha a pausa mínima acima de 8 s.
- Personalize as mensagens com o nome do contato e ofereça como sair da lista.
- Deixe o celular com internet de vez em quando para a conexão continuar ativa.

## 8. Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| "Não foi possível falar com o servidor do WhatsApp" | `EVOLUTION_API_URL` errado ou sem DNS | Teste `curl $EVOLUTION_API_URL` de dentro do container do app |
| Opção QR Code não aparece | Variáveis da Evolution ausentes ou usuário não é admin | Confira as variáveis e o papel do usuário |
| Envia mas não recebe | A Evolution não alcança o app | Defina `EVOLUTION_WEBHOOK_BASE_URL` com um endereço que a Evolution alcance e reconecte |
| Disparo parado em "enviando" | Agendador não está rodando ou limite diário atingido | Confira o agendador (passo 3); no limite, ele volta a tentar a cada 30 min |
| Automação não continua depois da espera | Agendador não está rodando | Passo 3 |
| Status "Conexão perdida" | Celular desconectou o aparelho | Conecte de novo pelo QR Code |

## Meta com coexistência

Se a conta usa a API da Meta com o número também no app do celular (coexistência), as mensagens enviadas pelo celular aparecem na conversa da mesma forma, desde que o app da Meta assine o campo de webhook **`smb_message_echoes`**.
