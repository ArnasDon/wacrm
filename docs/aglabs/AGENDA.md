# Agenda (módulo em desenvolvimento)

## Primeira fatia: agenda interna, sem ativação

- Cada profissional é um recurso de uma empresa. A interface deve abrir na única
  profissional ativa, sem seletor. Tendo mais de uma, mostra o seletor e calcula
  os horários por profissional. Nenhuma preferência de horário da empresa é
  inferida automaticamente.
- `availableSlots` calcula horários livres usando duração, grade, janelas de
  trabalho e bloqueios. Todos os intervalos são `[início, fim)`. A camada de
  aplicação ainda deverá converter o expediente no fuso IANA da profissional em
  instantes UTC, com regras explícitas para mudanças de fuso. Uma consulta de
  disponibilidade não é uma garantia de reserva.
- O Postgres rejeita sobreposição de reservas ativas para a mesma profissional e
  empresa, incluindo requisições simultâneas. A chave de solicitação é por empresa;
  reapresentar a mesma solicitação recupera a reserva, e mudar o intervalo ou a
  profissional usando a mesma chave é erro. A migração não cria registros de
  clientes, tela, credenciais, integração nem gatilhos de atendimento.
- A operação interna faz somente o armazenamento atômico. **Não deve ser exposta
  diretamente ao navegador ou ao Hermes.** O serviço de agendamento ainda deve
  resolver a empresa pela sessão/conector, checar perfil e habilitação, validar
  expediente e bloqueios e auditar as alterações. Sem o serviço não há fluxo de
  agendamento, remarcação nem cancelamento para usuários.

## Sequência para o piloto

1. **Agenda no CRM:** vista semanal e dia, horários/bloqueios por profissional e
   indicador de fonte. Habilitação por empresa, desligada por padrão. Testar
   permissões, revogação e ausência de exposição entre empresas.
2. **Conector Google opcional:** conta de teste, agenda escolhida pelo admin,
   OAuth com escopo mínimo, sem importar histórico. Começar consultando apenas
   horários ocupados. Antes de escrever, escolher uma fonte oficial por agenda.
   `freeBusy` e escrita no Google não são atômicos; gravações no CRM e alterações
   manuais independentes no Google podem conflitar. Só habilitar gravação automática
   depois de definir um único caminho de escrita para os agendamentos do piloto,
   revalidação e tratamento de divergências, quedas e reenvios. Nenhuma confirmação
   ao cliente se a fonte oficial não confirmar a gravação.
3. **Atendente externo:** dar acesso às operações específicas por empresa/canal,
   inicialmente consultar, depois reservar, remarcar e cancelar. Token e acesso ao
   banco/Google ficam no servidor. Testes com dois pedidos para o mesmo horário,
   indisponibilidade, revogação e transferência humana. Usar contatos fictícios;
   não copiar dados clínicos ou histórico para este piloto.

Sem deploy, mudança de canal, alteração de outro módulo ou migração de agenda nesta etapa.

## Testes locais

```bash
npm test -- src/aglabs/agenda
supabase db start
supabase test db --local supabase/tests/aglabs_agenda_core.test.sql
```

Use apenas um banco de desenvolvimento descartável. Os dados do pgTAP são
fictícios e o teste desfaz a transação no final.
