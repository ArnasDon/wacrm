import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  sendEmailChangeVerificationMessage,
  sendPasswordResetEmailMessage,
  sendVerificationEmailMessage,
  setMailTransportForTests,
} from './mailer';

afterEach(() => {
  setMailTransportForTests(null);
  vi.restoreAllMocks();
});

describe('mailer (Nodemailer wrapper)', () => {
  it('refuses unmocked SMTP traffic in test environment', async () => {
    await expect(
      sendVerificationEmailMessage('user@example.com', 'https://app.test/verify?token=secret'),
    ).rejects.toThrow(/mocked in test environment/i);
  });

  it('sends verification, password reset, and email change messages via injected transport without logging tokens', async () => {
    const sent: Array<{ to: string; subject: string; html: string; from: string }> = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    setMailTransportForTests({
      async sendMail(msg) {
        sent.push(msg);
      },
    });

    await sendVerificationEmailMessage('a@example.com', 'https://app.test/verify?token=TOP_SECRET_1');
    await sendPasswordResetEmailMessage('a@example.com', 'https://app.test/reset?token=TOP_SECRET_2');
    await sendEmailChangeVerificationMessage('new@example.com', 'https://app.test/change?token=TOP_SECRET_3');

    expect(sent).toHaveLength(3);
    expect(sent[0].subject).toMatch(/verify/i);
    expect(sent[1].subject).toMatch(/reset/i);
    expect(sent[2].subject).toMatch(/confirm/i);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
  });
});
