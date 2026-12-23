import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailTransport {
  sendMail(message: EmailMessage & { from: string }): Promise<unknown>;
}

let _transporter: Transporter | null = null;
let _testTransport: MailTransport | null = null;

/** Test-only injection point so automated tests never hit a real SMTP server. */
export function setMailTransportForTests(transport: MailTransport | null): void {
  _testTransport = transport;
}

function getFromAddress(): string {
  return process.env.EMAIL_FROM?.trim() || 'no-reply@localhost';
}

function getSmtpTransporter(): Transporter {
  if (_transporter) return _transporter;

  const host = process.env.SMTP_HOST?.trim();
  const portRaw = process.env.SMTP_PORT?.trim();
  const port = portRaw ? Number(portRaw) : 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;

  if (!host) {
    throw new Error('SMTP_HOST is not configured');
  }

  _transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user && pass ? { auth: { user, pass } } : {}),
  });

  return _transporter;
}

/**
 * Send a transactional email via Nodemailer.
 * Security rule (Section 4B): never log tokens, verification/reset links, or SMTP credentials.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  const from = getFromAddress();
  if (_testTransport) {
    await _testTransport.sendMail({ ...message, from });
    return;
  }

  if (process.env.NODE_ENV === 'test') {
    // Safety net: refuse accidental SMTP traffic in test runs even if no mock was registered.
    throw new Error('Email transport must be mocked in test environment');
  }

  const transporter = getSmtpTransporter();
  await transporter.sendMail({ ...message, from });
}

export async function sendVerificationEmailMessage(
  to: string,
  url: string,
): Promise<void> {
  await sendEmail({
    to,
    subject: 'Verify your email address',
    text: `Please verify your email address by opening this link:\n\n${url}\n\nIf you did not create an account, you can ignore this email.`,
    html: `<p>Please verify your email address by clicking the link below:</p><p><a href="${escapeHtml(url)}">Verify email address</a></p><p>If you did not create an account, you can ignore this email.</p>`,
  });
}

export async function sendPasswordResetEmailMessage(
  to: string,
  url: string,
): Promise<void> {
  await sendEmail({
    to,
    subject: 'Reset your password',
    text: `Reset your password by opening this link:\n\n${url}\n\nIf you did not request a password reset, you can ignore this email.`,
    html: `<p>Reset your password by clicking the link below:</p><p><a href="${escapeHtml(url)}">Reset password</a></p><p>If you did not request a password reset, you can ignore this email.</p>`,
  });
}

export async function sendEmailChangeVerificationMessage(
  to: string,
  url: string,
): Promise<void> {
  await sendEmail({
    to,
    subject: 'Confirm your new email address',
    text: `Confirm your new email address by opening this link:\n\n${url}\n\nIf you did not request this change, you can ignore this email.`,
    html: `<p>Confirm your new email address by clicking the link below:</p><p><a href="${escapeHtml(url)}">Confirm email address</a></p><p>If you did not request this change, you can ignore this email.</p>`,
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
