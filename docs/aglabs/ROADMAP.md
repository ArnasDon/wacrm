# Roadmap

Cada marco é um milestone no GitHub. A ordem abaixo é a ordem de trabalho.

## M0 — Base do fork

- Plano, fluxo e decisões documentados (`docs/aglabs/`).
- Regra de proteção da `main`: só PR, com CI verde.
- Rotina semanal de sincronização com o upstream.
- Instalação de teste (VPS + Supabase) com domínio próprio.

**Pronto quando:** o fork roda em teste igual ao original e a sincronização semanal funciona.

## M1 — Evolution API (backend)

Ver [ADR 0001](./adr/0001-evolution-api-como-provedor.md).

1. Esquema: coluna de provedor e dados da instância por conta.
2. Cliente da Evolution API (instâncias, envio, mídia, status).
3. Conectar e desconectar por QR Code, uma instância por conta.
4. Webhook de entrada: mensagens, status, reações e estado da conexão.
5. Envio: texto, mídia, reação e "digitando", roteados pelo provedor da conta.
6. Mídia recebida: download e espelhamento para o storage.
7. Disparos pela Evolution: sem templates da Meta, com intervalo e limite para não bloquear o número.
8. Testes automatizados de cada parte e documentação de configuração.

**Pronto quando:** uma conta conecta o número por QR Code e conversa pela caixa de entrada, com IA e automações funcionando como na Meta, sem afetar as contas que usam a Meta.

## M2 — Interface

- Escolha da direção visual a partir da pesquisa de referências.
- Tema e componentes próprios, sem reescrever as telas do upstream.
- Primeira configuração guiada: conectar o WhatsApp, importar contatos, montar o funil.
- Experiência no celular.

## M3 — Bot de IA

- Agente com ferramentas: completar a ficha do contato, abrir e avançar negócio, passar para a equipe. Agendar fica de fora: o CRM não tem agenda.
- Modelos de prompt por nicho (barbearia, clínica, loja), configuráveis pela conta.
- Números do agente: conversas, resolvidas sem a equipe e passadas para a equipe. O custo fica no Modo Avançado (tela do original).
