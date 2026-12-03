# Testes de ponta a ponta (Tom CRM)

Abrem o app publicado num navegador de verdade e conferem o caminho inteiro:

- **telas.spec.mjs**: cada tela principal abre sem erro, sem erro de servidor e sem rolagem para o lado, nos dois modos (Assistente e Avançado), no computador e no celular.
- **mensagem.spec.mjs**: uma mensagem de cliente entra pelo webhook da Evolution, como o servidor da Evolution enviaria, e aparece em Conversas uma vez só (o reenvio do mesmo id é ignorado). O contato de teste (DDD 00, que não existe) é apagado no fim.

Use uma conta de teste: com IA, automações e fluxos desligados nada é enviado ao número falso.

## Como rodar

Precisa de acesso SSH ao servidor Docker onde o app roda. Os scripts rodam dentro do container do app, que já tem a chave de serviço e a `ENCRYPTION_KEY`; nenhum segredo sai do servidor.

```bash
cd e2e
npm install
npx playwright install chromium-headless-shell

export E2E_BASE_URL=https://seu-ambiente-de-teste
export E2E_EMAIL=admin-da-conta-de-teste@exemplo.com   # entra por link mágico, sem senha
export E2E_ACCOUNT_ID=<uuid da conta de teste>
export E2E_SSH=usuario@servidor                        # E2E_SSH_KEY opcional
export E2E_SERVICE=wacrm-teste                         # serviço Docker do app

npx playwright test
```

Rode depois de cada publicação no ambiente de teste.
