import { expect, it } from 'vitest';
import type { Message } from '@/types';
import { failureReason, recipientFailure } from './failure-reason';

const failed = (extra: object) => ({ id: 'm', status: 'failed', ...extra }) as Message;

it('recognises the frequent codes, wherever they come from', () => {
  expect(failureReason(failed({ error_code: 131047, error_title: 'Re-engagement message' }))).toEqual({ known: '131047' });
  expect(failureReason(failed({ id: 'temp-1', failureDetail: 'Meta API error: (#131026) Message undeliverable' }))).toEqual({ known: '131026' });
});

it('shows what Meta said for the others, and nothing when nobody said', () => {
  expect(failureReason(failed({ error_code: 131053, error_title: 'Media upload error', error_details: 'Unsupported type' })))
    .toEqual({ meta: 'Media upload error: Unsupported type' });
  expect(failureReason(failed({ id: 'temp-1', failureCode: 'meta_error', failureDetail: 'Meta API error: Unsupported type' })))
    .toEqual({ meta: 'Unsupported type' });
  expect(failureReason(failed({}))).toEqual({});
});

it('never repeats what our own server said: it goes by its code or its status (UX-010)', () => {
  const refused = (failureCode?: string | number) =>
    failureReason(failed({ id: 'temp-1', failure: 'rejected', failureDetail: 'Some English text', failureCode }));
  expect(refused('whatsapp_not_configured')).toEqual({ known: 'notConfigured' });
  expect(refused('bad_request')).toEqual({ error: 'invalid' });
  expect(refused('template_malformed')).toEqual({ error: 'server' });
  expect(refused(429)).toEqual({ error: 'tooMany' });
  expect(refused(403)).toEqual({ error: 'forbidden' });
});

it('explains why a recipient of a broadcast did not get it', () => {
  expect(recipientFailure('Invalid phone number format')).toEqual({ known: 'invalidPhone' });
  expect(recipientFailure('WhatsApp not configured. Please set up your WhatsApp integration first.')).toEqual({ known: 'notConfigured' });
  expect(recipientFailure('Failed to fetch')).toEqual({ error: 'network' });
  expect(recipientFailure('(#131026) Message undeliverable')).toEqual({ known: '131026' });
  expect(recipientFailure('Template name does not exist')).toEqual({ meta: 'Template name does not exist' });
  expect(recipientFailure(null)).toEqual({});
});
