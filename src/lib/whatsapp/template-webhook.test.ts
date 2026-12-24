import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountConflictError } from '@/lib/db/repositories/account-errors';

const h = vi.hoisted(() => ({
  findWhatsappConfigsByWabaId: vi.fn(),
  findMessageTemplateByAccountAndMetaId: vi.fn(),
  updateMessageTemplate: vi.fn(),
  createMessageTemplate: vi.fn(),
  saveWhatsappAppSecretBinding: vi.fn(),
}));

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  findWhatsappConfigsByWabaId: h.findWhatsappConfigsByWabaId,
  findMessageTemplateByAccountAndMetaId:
    h.findMessageTemplateByAccountAndMetaId,
  updateMessageTemplate: h.updateMessageTemplate,
  createMessageTemplate: h.createMessageTemplate,
  saveWhatsappAppSecretBinding: h.saveWhatsappAppSecretBinding,
}));

import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from './template-webhook';

const SINGLE_APP = { secret: 'app-secret', hasOtherApps: false };
const CONFIG = {
  id: 'cfg-1',
  account_id: 'acc-1',
  user_id: 'admin-1',
  access_token: 'enc',
  app_secret_binding: null,
};

describe('isTemplateWebhookField', () => {
  it('recognises the three template fields', () => {
    expect(isTemplateWebhookField('message_template_status_update')).toBe(true);
    expect(isTemplateWebhookField('message_template_quality_update')).toBe(true);
    expect(isTemplateWebhookField('message_template_components_update')).toBe(
      true,
    );
  });
  it('rejects messaging fields', () => {
    expect(isTemplateWebhookField('messages')).toBe(false);
    expect(isTemplateWebhookField('message_status')).toBe(false);
  });
});

describe('handleTemplateWebhookChange — status update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.findWhatsappConfigsByWabaId.mockResolvedValue([CONFIG]);
    h.findMessageTemplateByAccountAndMetaId.mockResolvedValue({ id: 'row-1' });
    h.updateMessageTemplate.mockResolvedValue({ id: 'row-1' });
    h.createMessageTemplate.mockResolvedValue({ id: 'row-new' });
  });

  it('flips status to APPROVED and clears any rejection_reason', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'APPROVED',
        message_template_id: 12345,
        message_template_name: 'order_confirmation',
        message_template_language: 'en_US',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findMessageTemplateByAccountAndMetaId).toHaveBeenCalledWith(
      'acc-1',
      '12345',
    );
    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      status: 'APPROVED',
      rejectionReason: null,
      submissionError: null,
    });
  });

  it('persists the reason field on REJECTED', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'REJECTED',
        message_template_id: 'TMPL_99',
        reason: 'Template uses non-compliant language.',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      status: 'REJECTED',
      rejectionReason: 'Template uses non-compliant language.',
      submissionError: null,
    });
  });

  it('falls back to a generic reason when REJECTED has no `reason`', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'REJECTED', message_template_id: '7' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.updateMessageTemplate).toHaveBeenCalledWith(
      'acc-1',
      'row-1',
      expect.objectContaining({
        status: 'REJECTED',
        rejectionReason: 'Rejected by Meta',
      }),
    );
  });

  it('maps REINSTATED to APPROVED and clears the old rejection', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'REINSTATED', message_template_id: '1' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      status: 'APPROVED',
      rejectionReason: null,
      submissionError: null,
    });
  });

  it.each(['FLAGGED', 'LIMIT_EXCEEDED', 'LOCKED', 'ARCHIVED', 'SOMETHING_NEW'])(
    'leaves the row untouched on %s, which is not a status we track',
    async (event) => {
      await handleTemplateWebhookChange({
        field: 'message_template_status_update',
        value: { event, message_template_id: '1' },
        wabaId: 'WABA-1',
        signer: SINGLE_APP,
      });

      expect(h.findWhatsappConfigsByWabaId).not.toHaveBeenCalled();
      expect(h.updateMessageTemplate).not.toHaveBeenCalled();
    },
  );

  it('keeps the rejection reason when a template is paused or disabled', async () => {
    for (const event of ['PAUSED', 'DISABLED', 'IN_APPEAL']) {
      vi.clearAllMocks();
      h.findWhatsappConfigsByWabaId.mockResolvedValue([CONFIG]);
      h.findMessageTemplateByAccountAndMetaId.mockResolvedValue({ id: 'row-1' });
      await handleTemplateWebhookChange({
        field: 'message_template_status_update',
        value: { event, message_template_id: '1' },
        wabaId: 'WABA-1',
        signer: SINGLE_APP,
      });
      expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
        status: event,
      });
    }
  });

  it('maps DELETED to PENDING_DELETION', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'DELETED', message_template_id: '1' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      status: 'PENDING_DELETION',
    });
  });

  it('normalises PENDING_REVIEW → PENDING', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'PENDING_REVIEW', message_template_id: '1' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      status: 'PENDING',
      rejectionReason: null,
      submissionError: null,
    });
  });

  it('logs and exits when meta_template_id is missing (no UPDATE issued)', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'APPROVED' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findWhatsappConfigsByWabaId).not.toHaveBeenCalled();
    expect(h.updateMessageTemplate).not.toHaveBeenCalled();
  });

  it('writes nothing when the event carries no WABA id', async () => {
    const warn = vi.spyOn(console, 'warn');
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'APPROVED',
        message_template_id: '12345',
        message_template_name: 'mystery',
      },
      signer: SINGLE_APP,
    });

    expect(String(warn.mock.calls[0][0])).toContain('no WABA id');
    expect(h.findWhatsappConfigsByWabaId).not.toHaveBeenCalled();
    expect(h.updateMessageTemplate).not.toHaveBeenCalled();
  });

  it('updates only templates of the accounts connected to the WABA', async () => {
    h.findWhatsappConfigsByWabaId.mockResolvedValue([
      CONFIG,
      { ...CONFIG, id: 'cfg-2', account_id: 'acc-2', user_id: 'admin-2' },
    ]);
    h.findMessageTemplateByAccountAndMetaId.mockImplementation(
      async (accountId: string) => ({ id: `row-${accountId}` }),
    );

    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'PAUSED', message_template_id: '12345' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findWhatsappConfigsByWabaId).toHaveBeenCalledWith('WABA-1');
    expect(h.findMessageTemplateByAccountAndMetaId).toHaveBeenCalledWith(
      'acc-1',
      '12345',
    );
    expect(h.findMessageTemplateByAccountAndMetaId).toHaveBeenCalledWith(
      'acc-2',
      '12345',
    );
    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-acc-1', {
      status: 'PAUSED',
    });
    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-2', 'row-acc-2', {
      status: 'PAUSED',
    });
  });

  it('writes nothing when the account lookup fails', async () => {
    h.findWhatsappConfigsByWabaId.mockRejectedValue(new Error('boom'));

    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'PAUSED', message_template_id: '12345' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findWhatsappConfigsByWabaId).toHaveBeenCalledWith('WABA-1');
    expect(h.updateMessageTemplate).not.toHaveBeenCalled();
    expect(h.createMessageTemplate).not.toHaveBeenCalled();
  });
});

describe('handleTemplateWebhookChange — unknown template stub (#534)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.findWhatsappConfigsByWabaId.mockResolvedValue([CONFIG]);
    h.findMessageTemplateByAccountAndMetaId.mockResolvedValue(null);
    h.updateMessageTemplate.mockResolvedValue({ id: 'row-1' });
    h.createMessageTemplate.mockResolvedValue({ id: 'row-new' });
  });

  it('inserts a stub row for a 0-row status update when exactly one config matches the WABA', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'APPROVED',
        message_template_id: 555,
        message_template_name: 'created_in_meta',
        message_template_language: 'de',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findWhatsappConfigsByWabaId).toHaveBeenCalledWith('WABA-1');
    expect(h.createMessageTemplate).toHaveBeenCalledWith('acc-1', 'admin-1', {
      metaTemplateId: '555',
      name: 'created_in_meta',
      language: 'de',
      bodyText: '',
      status: 'APPROVED',
      rejectionReason: null,
      qualityScore: null,
    });
  });

  it('carries the rejection reason into the stub on REJECTED and defaults language to en_US', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'REJECTED',
        message_template_id: '556',
        message_template_name: 'spammy',
        reason: 'INVALID_FORMAT',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.createMessageTemplate).toHaveBeenCalledWith(
      'acc-1',
      'admin-1',
      expect.objectContaining({
        status: 'REJECTED',
        rejectionReason: 'INVALID_FORMAT',
        language: 'en_US',
      }),
    );
  });

  it('warns with the WABA id and inserts nothing when no config matches', async () => {
    const warn = vi.spyOn(console, 'warn');
    h.findWhatsappConfigsByWabaId.mockResolvedValue([]);

    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'APPROVED',
        message_template_id: '557',
        message_template_name: 'orphan',
      },
      wabaId: 'WABA-NOBODY',
      signer: SINGLE_APP,
    });

    expect(h.createMessageTemplate).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0][0]);
    expect(message).toContain('WABA WABA-NOBODY');
    expect(message).toContain('557');
    expect(message).toContain('no whatsapp_config rows');
  });

  it('refuses to guess the tenant when several configs share the WABA id', async () => {
    const warn = vi.spyOn(console, 'warn');
    h.findWhatsappConfigsByWabaId.mockResolvedValue([
      CONFIG,
      { ...CONFIG, id: 'cfg-2', account_id: 'acc-2', user_id: 'admin-2' },
    ]);

    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'APPROVED',
        message_template_id: '558',
        message_template_name: 'shared',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.createMessageTemplate).not.toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('2 matching configs');
  });

  it('inserts a stub with qualityScore (and no status) for a 0-row quality update', async () => {
    const warn = vi.spyOn(console, 'warn');

    await handleTemplateWebhookChange({
      field: 'message_template_quality_update',
      value: {
        message_template_id: '559',
        message_template_name: 'created_in_meta',
        message_template_language: 'en_US',
        previous_quality_score: 'UNKNOWN',
        new_quality_score: 'RED',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.createMessageTemplate).toHaveBeenCalledWith('acc-1', 'admin-1', {
      metaTemplateId: '559',
      name: 'created_in_meta',
      language: 'en_US',
      bodyText: '',
      status: undefined,
      rejectionReason: null,
      qualityScore: 'RED',
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns (with the WABA id) on a 0-row quality update when the tenant cannot be resolved', async () => {
    const warn = vi.spyOn(console, 'warn');
    h.findWhatsappConfigsByWabaId.mockResolvedValue([]);

    await handleTemplateWebhookChange({
      field: 'message_template_quality_update',
      value: {
        message_template_id: '560',
        message_template_name: 'orphan',
        new_quality_score: 'GREEN',
      },
      wabaId: 'WABA-NOBODY',
      signer: SINGLE_APP,
    });

    expect(h.createMessageTemplate).not.toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('quality update');
    expect(String(warn.mock.calls[0][0])).toContain('WABA WABA-NOBODY');
  });

  it('retries the update once when the stub insert hits a conflict (unique violation)', async () => {
    const warn = vi.spyOn(console, 'warn');
    h.findMessageTemplateByAccountAndMetaId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'row-raced' });
    h.createMessageTemplate.mockRejectedValueOnce(
      new AccountConflictError('duplicate key'),
    );

    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: {
        event: 'PAUSED',
        message_template_id: '561',
        message_template_name: 'raced',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findMessageTemplateByAccountAndMetaId).toHaveBeenCalledTimes(2);
    expect(h.updateMessageTemplate).toHaveBeenCalledWith(
      'acc-1',
      'row-raced',
      { status: 'PAUSED' },
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not create a stub when the event has no template name', async () => {
    const warn = vi.spyOn(console, 'warn');

    await handleTemplateWebhookChange({
      field: 'message_template_status_update',
      value: { event: 'APPROVED', message_template_id: '562' },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.createMessageTemplate).not.toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('no message_template_name');
  });
});

describe('handleTemplateWebhookChange — quality update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.findWhatsappConfigsByWabaId.mockResolvedValue([CONFIG]);
    h.findMessageTemplateByAccountAndMetaId.mockResolvedValue({ id: 'row-1' });
    h.updateMessageTemplate.mockResolvedValue({ id: 'row-1' });
  });

  it('sets qualityScore from new_quality_score', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_quality_update',
      value: {
        message_template_id: '99',
        previous_quality_score: 'GREEN',
        new_quality_score: 'YELLOW',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.findMessageTemplateByAccountAndMetaId).toHaveBeenCalledWith(
      'acc-1',
      '99',
    );
    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      qualityScore: 'YELLOW',
    });
  });

  it('stores null for unrecognised quality scores', async () => {
    await handleTemplateWebhookChange({
      field: 'message_template_quality_update',
      value: {
        message_template_id: '99',
        new_quality_score: 'PURPLE',
      },
      wabaId: 'WABA-1',
      signer: SINGLE_APP,
    });

    expect(h.updateMessageTemplate).toHaveBeenCalledWith('acc-1', 'row-1', {
      qualityScore: null,
    });
  });
});

describe('handleTemplateWebhookChange — components update', () => {
  it('is an info-log no-op (does not write to DB)', async () => {
    vi.clearAllMocks();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await handleTemplateWebhookChange({
      field: 'message_template_components_update',
      value: {
        message_template_id: '5',
        message_template_name: 'x',
      },
      signer: SINGLE_APP,
    });

    expect(h.findWhatsappConfigsByWabaId).not.toHaveBeenCalled();
    expect(h.updateMessageTemplate).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalled();
  });
});

describe('handleTemplateWebhookChange — unknown field', () => {
  it('is a defensive no-op', async () => {
    vi.clearAllMocks();
    await handleTemplateWebhookChange({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      field: 'message_template_future_field' as any,
      value: {},
      signer: SINGLE_APP,
    });

    expect(h.findWhatsappConfigsByWabaId).not.toHaveBeenCalled();
  });
});
