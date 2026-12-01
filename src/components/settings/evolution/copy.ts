// AG LABS: strings for the Evolution connection panel. Kept here instead of
// messages/*.json so upstream catalogue changes never conflict with ours.
const pt = {
  loading: 'Carregando…',
  chooseLabel: 'Como conectar o WhatsApp',
  optionQr: 'QR Code',
  optionMeta: 'API oficial da Meta',
  title: 'WhatsApp',
  description:
    'Conecte o WhatsApp da empresa lendo um QR Code com o celular. As conversas chegam na caixa de entrada da equipe.',
  state: {
    none: 'Não conectado',
    connecting: 'Aguardando leitura do QR Code',
    open: 'Conectado',
    close: 'Conexão perdida',
  },
  connect: 'Conectar WhatsApp',
  reconnect: 'Reconectar WhatsApp',
  reconnectConfirm:
    'Você vai precisar do celular da empresa para ler um novo QR Code. O envio e o recebimento ficam pausados até a reconexão.',
  keepConnection: 'Voltar',
  quiet:
    'Houve mensagens enviadas nas últimas 6 horas e nenhuma recebida pelo CRM. Envie uma mensagem de teste de outro número. Se ela não chegar, reconecte o WhatsApp.',
  openSettings: 'Abrir configurações do WhatsApp',
  disconnect: 'Desconectar',
  cancel: 'Cancelar conexão',
  qrAlt: 'QR Code para conectar o WhatsApp',
  steps: [
    'Abra o WhatsApp no celular da empresa.',
    'Toque em Mais opções (⋮) ou Configurações e escolha Aparelhos conectados.',
    'Toque em Conectar um aparelho e aponte a câmera para o código.',
  ],
  notice:
    'Esta conexão usa o WhatsApp do celular. Evite disparos em massa para contatos que não conhecem a empresa: o WhatsApp pode bloquear o número.',
  openHint:
    'Mantenha o celular com internet de vez em quando para a conexão continuar ativa.',
  connectedToast: 'WhatsApp conectado',
  errors: {
    meta_connected:
      'Esta conta já usa a API oficial da Meta. Desconecte-a antes.',
    not_configured: 'A conexão por QR Code não está disponível neste servidor.',
    instance_missing:
      'O servidor perdeu esta conexão. Cancele a conexão atual e gere um novo QR Code.',
    default:
      'Não foi possível falar com o servidor do WhatsApp. Tente de novo.',
  },
};

type Copy = typeof pt;

const en: Copy = {
  loading: 'Loading…',
  chooseLabel: 'How to connect WhatsApp',
  optionQr: 'QR code',
  optionMeta: "Meta's official API",
  title: 'WhatsApp',
  description:
    "Connect your business WhatsApp by scanning a QR code with your phone. Conversations arrive in the team's inbox.",
  state: {
    none: 'Not connected',
    connecting: 'Waiting for the QR code scan',
    open: 'Connected',
    close: 'Connection lost',
  },
  connect: 'Connect WhatsApp',
  reconnect: 'Reconnect WhatsApp',
  reconnectConfirm:
    'You’ll need the company phone to scan a new QR code. Sending and receiving pause until you reconnect.',
  keepConnection: 'Go back',
  quiet:
    'Messages went out in the last 6 hours, but none reached the CRM. Send a test message from another number. If it doesn’t arrive, reconnect WhatsApp.',
  openSettings: 'Open WhatsApp settings',
  disconnect: 'Disconnect',
  cancel: 'Cancel connection',
  qrAlt: 'QR code to connect WhatsApp',
  steps: [
    "Open WhatsApp on the business's phone.",
    'Tap More options (⋮) or Settings and choose Linked devices.',
    'Tap Link a device and point the camera at the code.',
  ],
  notice:
    "This connection uses the phone's WhatsApp. Avoid bulk messages to contacts who don't know the business: WhatsApp may ban the number.",
  openHint:
    'Keep the phone online now and then so the connection stays active.',
  connectedToast: 'WhatsApp connected',
  errors: {
    meta_connected:
      "This account already uses Meta's official API. Disconnect it first.",
    not_configured: 'QR code connection is not available on this server.',
    instance_missing:
      'The server lost this connection. Cancel the current connection and generate a new QR code.',
    default: "Couldn't reach the WhatsApp server. Try again.",
  },
};

export function evolutionCopy(locale: string | undefined): Copy {
  return locale === 'pt' ? pt : en;
}
