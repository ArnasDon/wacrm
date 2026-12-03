# Tom CRM — wacrm edição AG LABS

Fork do [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) mantido pela AG LABS, com o nome **Tom CRM**. O objetivo é um CRM de WhatsApp para pequenas e médias empresas que ainda não têm um: caixa de entrada compartilhada, contatos, funil de vendas, disparos, automações e um bot de IA.

O que este fork acrescenta ao original:

- **Conexão pela Evolution API** (WhatsApp por QR Code), ao lado da API oficial da Meta. Cada conta escolhe o provedor.
- **Interface pensada para PMEs**, com primeira configuração guiada e uso no celular.
- **Agente de atendimento com IA**: responde, completa a ficha do contato, abre e avança negócios no funil e passa para a equipe.

## Documentos

| Documento | Conteúdo |
|---|---|
| [evolution.md](./evolution.md) | Como instalar e conectar o WhatsApp por QR Code (Evolution API) |
| [avatar.md](./avatar.md) | Avatares do Tom e do agente de atendimento, e a marca |
| [ROADMAP.md](./ROADMAP.md) | Marcos, ordem de trabalho e critérios de pronto |
| [FLUXO.md](./FLUXO.md) | Branches, PRs, issues e sincronização com o upstream |
| [adr/](./adr/) | Decisões de arquitetura |

## Regras de ouro

1. **Código nosso fica em arquivos nossos.** Novos módulos vão em pastas próprias (`src/lib/whatsapp/evolution/`, `src/app/api/evolution/`, `docs/aglabs/`). Arquivos do upstream só recebem mudanças pequenas e comentadas com `// AG LABS:`.
2. **Nada de dado de cliente no repositório.** Chaves, prompts, bases de conhecimento e configurações de cada cliente ficam no banco ou em variáveis de ambiente.
3. **Toda mudança entra por PR** com o CI verde.
4. **O que for genérico volta para o upstream** (correções de bugs, segurança, melhorias de backend), para a divergência continuar pequena.
