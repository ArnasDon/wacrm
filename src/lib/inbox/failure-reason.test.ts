import { expect, it } from 'vitest';
import type { Message } from '@/types';
import { failureReason } from './failure-reason';

const failed = (extra: object) => ({ id: 'm', status: 'failed', ...extra }) as Message;

it('recognises the frequent codes, wherever they come from', () => {
  expect(failureReason(failed({ error_code: 131047, error_title: 'Re-engagement message' }))).toEqual({ known: '131047' });
  expect(failureReason(failed({ id: 'temp-1', failureDetail: 'Meta API error: (#131026) Message undeliverable' }))).toEqual({ known: '131026' });
});

it('shows what Meta said for the others, and nothing when nobody said', () => {
  expect(failureReason(failed({ error_code: 131053, error_title: 'Media upload error', error_details: 'Unsupported type' })))
    .toEqual({ text: 'Media upload error: Unsupported type' });
  expect(failureReason(failed({}))).toEqual({});
});
