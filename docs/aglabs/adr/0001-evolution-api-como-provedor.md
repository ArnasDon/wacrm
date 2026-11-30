# ADR 0001 — Evolution API como segundo provedor de WhatsApp

- **Status:** aceito
- **Data:** 2026-11-30

## Contexto

O wacrm fala só com a WhatsApp Cloud API oficial da Meta. A maioria das pequenas empresas brasileiras não tem conta verificada na Meta e não quer pagar por conversa; usa o WhatsApp comum pelo celular. A Evolution API conecta um número por QR Code e já roda na nossa infraestrutura.

Hoje, cada conta do wacrm tem uma linha em `whatsapp_config` (`phone_number_id`, `access_token` criptografado etc.). O webhook da Meta (`src/app/api/whatsapp/webhook/route.ts`) normaliza o evento e chama `processWebhook`, que faz todo o resto: contato, conversa, mensagem, mídia, automações e IA. O envio passa pelas funções de `src/lib/whatsapp/meta-api.ts`.

## Decisão

Adicionar a Evolution como **provedor por conta**, reaproveitando todo o processamento existente e tocando o mínimo possível no código do upstream.

1. **Uma instância da Evolution por conta.** O nome da instância é derivado do id da conta. Cada instância tem token próprio, guardado criptografado como o `access_token` atual.
2. **Esquema:** migração `9001_aglabs_whatsapp_provider` adiciona `provider` (`meta` | `evolution`, padrão `meta`), `evolution_instance` e `evolution_webhook_secret` em `whatsapp_config`. Em contas Evolution, `phone_number_id` recebe `evo:<instância>` e `access_token` guarda a chave da instância, criptografada; assim a unicidade, o roteamento e o código existente continuam valendo sem tornar colunas do upstream opcionais.
3. **Entrada:** nova rota `src/app/api/evolution/webhook/[instance]/route.ts`. Ela valida o segredo da instância (cabeçalho `x-wacrm-webhook-secret`), converte o evento da Evolution para o formato do webhook da Meta, assina o corpo com `META_APP_SECRET` e o entrega ao `POST` do webhook da Meta. Assim o processamento é o mesmo código para os dois provedores, sem nenhuma mudança na rota do upstream. (A ideia inicial era exportar `processWebhook`, mas o Next.js não aceita exportações extras em arquivos de rota.) Por isso, uma implantação só com Evolution também precisa de `META_APP_SECRET`, com qualquer valor aleatório.
   - Mídia recebida ganha o id `evo.<instância>.<id da mensagem>`. `getMediaUrl` e `downloadMedia` em `meta-api.ts` têm uma guarda de uma linha que busca os bytes na Evolution com a chave da própria conta, então o espelhamento de mídia e o proxy `/api/whatsapp/media` funcionam sem alteração. Uma conta não consegue ler mídia de outra instância, porque a Evolution recusa a chave.
   - Ficam de fora, por enquanto: grupos, status, mensagens enviadas pelo próprio celular (`fromMe`) e remetentes só com LID sem número alternativo.
   - **Conexão (#7):** `/api/evolution/connection` (GET estado e QR, POST conectar, DELETE desconectar), só owner e admin, sempre na conta de quem chama. Cada conexão gera uma chave de instância e um segredo de webhook novos, guardados criptografados. `connection.update` mantém `whatsapp_config.status` em dia. Guardas de uma linha em `verifyPhoneNumber` e `getPhoneNumberHealth` fazem a visão geral, o indicador do painel e o GET de configuração mostrarem o número da Evolution. Em Configurações → WhatsApp, `page.tsx` troca `<WhatsAppConfig />` por um painel nosso que oferece QR Code ou API oficial e cai no painel original quando a Evolution não está configurada.
4. **Saída (#9):** nas funções de envio de `meta-api.ts`, uma guarda de uma linha desvia para `src/lib/whatsapp/evolution/send.ts` quando o `phoneNumberId` começa com `evo:`. Todos os pontos que já enviam mensagem (inbox, automações, fluxos, IA) passam a funcionar sem alteração.
   - Botões e listas viram um menu numerado em texto, porque o WhatsApp comum não recebe esses formatos de forma confiável. No motor de fluxos, uma guarda de uma linha aceita a resposta digitada (número ou título da opção) e avança o fluxo como se a opção tivesse sido tocada.
   - Templates da Meta dão erro claro. O indicador de digitação é ignorado, porque na Meta ele usa o id da mensagem recebida, que não identifica a conversa na Evolution. Reações do inbox vão para mensagens do cliente.
5. **Recursos sem equivalente** na Evolution (templates aprovados, botões interativos oficiais, saúde do número na Meta) ficam ocultos ou com alternativa para contas Evolution: disparo com texto livre, intervalo e limite diário.
6. **Configuração da implantação:** `EVOLUTION_API_URL` e `EVOLUTION_API_KEY` (chave global, usada só no servidor para criar e gerenciar instâncias).

## Consequências

- **Diferença do upstream:** alguns `export` e guardas de uma linha, todas marcadas com `// AG LABS:`. A sincronização semanal continua simples.
- O processamento de mensagens continua sendo um só, e as melhorias do upstream valem automaticamente para as contas Evolution.
- Risco: a Evolution usa o WhatsApp não oficial, então o número pode ser bloqueado por uso abusivo. Os disparos precisam de limites, e o cliente é avisado na tela de conexão.
- Se o formato de evento da Meta mudar no upstream, o conversor da Evolution precisa acompanhar. Os testes do conversor detectam isso.
