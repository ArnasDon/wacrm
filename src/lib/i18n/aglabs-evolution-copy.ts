// AG LABS: wording for screens that talk about Meta-only rules (template
// approval, 24h window, sample values for review). On accounts connected
// by QR code (Evolution API) these strings replace the upstream ones via
// useEvolutionCopy(). Kept out of messages/*.json so upstream catalogue
// changes never conflict with ours. Keys mirror the upstream namespaces.

type Tree = { [key: string]: string | Tree };

const pt: Record<string, Tree> = {
  'Settings.templates': {
    description:
      'Modelos são mensagens prontas, com variáveis, para usar em disparos, automações e na caixa de entrada. No WhatsApp conectado por QR Code eles ficam prontos assim que você salva.',
    dialogNewDesc:
      'Crie uma mensagem pronta. Ela fica disponível na hora para disparos, automações e a caixa de entrada.',
    dialogEditDesc: 'Salve suas alterações. O modelo continua pronto para uso.',
    editTitle: 'Editar modelo',
    nameFixed: 'O nome não muda depois de criado — crie um novo modelo para alterá-lo.',
    langFixed: 'O idioma não muda depois de criado.',
    categoryFixed: 'A categoria não muda depois de criada.',
    langHint: 'Serve só para organizar seus modelos, ex.: <code>pt_BR</code>.',
    headerSamplePlaceholder: 'Valor de exemplo para {{1}} (usado na pré-visualização)',
    imageHint: 'Envie um JPEG/PNG (até 5 MB) ou cole um link HTTPS público. A imagem vai junto com a mensagem.',
    mediaHint: 'Envie um arquivo ou cole um link HTTPS público. O arquivo vai junto com a mensagem.',
    sampleValues: 'Valores de exemplo (usados na pré-visualização)',
    deleteLocalDesc:
      '"{name}" será excluído. Disparos e automações que usam este modelo deixarão de enviá-lo. Não é possível desfazer.',
  },
  'Inbox.templatePicker': {
    pickTemplate: 'Escolha um modelo para enviar a este contato.',
    fillPlaceholders: 'Preencha as variáveis para visualizar e enviar este modelo.',
    noApprovedTemplates: 'Nenhum modelo ainda',
    noApprovedTemplatesHint: 'Crie um modelo em Configurações → Modelos. Ele fica pronto para uso assim que você salva.',
  },
  'Broadcasts.page': {
    subtitle: 'Envie mensagens em massa para seus contatos usando seus modelos, com intervalo entre os envios.',
  },
  'Broadcasts.wizard': {
    chooseTemplate: { subtitle: 'Selecione o modelo de mensagem do seu disparo.' },
    personalize: {
      unmappedWarning:
        'Associe todas as variáveis antes de continuar — ainda faltam <mono>{keys}</mono>. Caso contrário, elas sairão em branco na mensagem.',
    },
  },
  'Dashboard.overview.setup': {
    steps: {
      template: {
        title: 'Crie um modelo de mensagem',
        description: 'Mensagens prontas para usar em disparos, automações e na caixa de entrada.',
      },
    },
  },
  'Dashboard.overview.health': {
    qrConnected: 'Conectado por QR Code',
  },
};

const en: Record<string, Tree> = {
  'Settings.templates': {
    description:
      'Templates are ready-made messages with variables for broadcasts, automations and the inbox. On WhatsApp connected by QR code they are ready as soon as you save them.',
    dialogNewDesc:
      'Create a ready-made message. It is available right away for broadcasts, automations and the inbox.',
    dialogEditDesc: 'Save your changes. The template stays ready to use.',
    editTitle: 'Edit template',
    nameFixed: "The name can't change after creation — create a new template to rename it.",
    langFixed: "The language can't change after creation.",
    categoryFixed: "The category can't change after creation.",
    langHint: 'Only used to organize your templates, e.g. <code>en_US</code>.',
    headerSamplePlaceholder: 'Sample value for {{1}} (used in the preview)',
    imageHint: 'Upload a JPEG/PNG (up to 5 MB) or paste a public HTTPS link. The image is sent with the message.',
    mediaHint: 'Upload a file or paste a public HTTPS link. The file is sent with the message.',
    sampleValues: 'Sample values (used in the preview)',
    deleteLocalDesc:
      '"{name}" will be deleted. Broadcasts and automations using this template will stop sending it. This cannot be undone.',
  },
  'Inbox.templatePicker': {
    pickTemplate: 'Choose a template to send to this contact.',
    fillPlaceholders: 'Fill in the variables to preview and send this template.',
    noApprovedTemplates: 'No templates yet',
    noApprovedTemplatesHint: 'Create a template in Settings → Templates. It is ready to use as soon as you save it.',
  },
  'Broadcasts.page': {
    subtitle: 'Send bulk messages to your contacts using your templates, with a pause between sends.',
  },
  'Broadcasts.wizard': {
    chooseTemplate: { subtitle: 'Select the message template for your broadcast.' },
    personalize: {
      unmappedWarning:
        'Map every placeholder before continuing — still missing <mono>{keys}</mono>. Otherwise they will be blank in the message.',
    },
  },
  'Dashboard.overview.setup': {
    steps: {
      template: {
        title: 'Create a message template',
        description: 'Ready-made messages for broadcasts, automations and the inbox.',
      },
    },
  },
  'Dashboard.overview.health': {
    qrConnected: 'Connected by QR code',
  },
};

/** Evolution copy for one upstream namespace, or null when none exists. */
export function evolutionCopyFor(locale: string, namespace: string): Tree | null {
  return (locale === 'pt' ? pt : en)[namespace] ?? null;
}

/** Value at a dotted key inside a namespace tree. */
export function lookupCopy(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}
