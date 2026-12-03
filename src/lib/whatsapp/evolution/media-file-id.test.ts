import { describe, expect, it } from 'vitest';
import { basenameFromUrl } from '@/lib/media/filename';
import { buildMediaPath } from '@/lib/storage/upload-media';
import { mirrorFileName } from '@/lib/whatsapp/mirror-inbound-media';
import { evolutionMediaId } from '@/lib/whatsapp/evolution/webhook';
import { mirrorMediaFileId } from './media-file-id';

const INSTANCE = 'wacrm-7ae92b9ed68249c49aaa0c68fbf054a5';
const ACCOUNT = '7ae92b9e-d682-49c4-9aaa-0c68fbf054a5';

function mirrorPath(messageId: string, mimeType: string, fileName?: string) {
  const name = mirrorFileName({
    mediaId: evolutionMediaId(INSTANCE, messageId),
    mimeType,
    fileName,
    messageTimestamp: '1764700000',
  });
  return buildMediaPath(ACCOUNT, name, null, 'inbound');
}

describe('mirrorMediaFileId', () => {
  it('keeps Meta ids as they are', () => {
    expect(mirrorMediaFileId('1234567890123456789')).toBe('1234567890123456789');
  });

  it('turns an Evolution id into a stable 20-digit name', () => {
    const id = evolutionMediaId(INSTANCE, '3A7A15828326C2F9E9F4');
    expect(mirrorMediaFileId(id)).toMatch(/^\d{20}$/);
    expect(mirrorMediaFileId(id)).toBe(mirrorMediaFileId(id));
  });

  it('gives each Evolution message its own storage object', () => {
    // Regression: the instance name filled the 40-char limit, so every
    // image of an account was written to the same object.
    const a = mirrorPath('3A7A15828326C2F9E9F4', 'image/jpeg');
    const b = mirrorPath('4A86C9DABDF9832765B2', 'image/jpeg');
    expect(a).not.toBe(b);
    expect(mirrorPath('3A7A15828326C2F9E9F4', 'image/jpeg')).toBe(a);
    expect(mirrorPath('ACFCB0027C9601DF55C0', 'audio/ogg')).not.toBe(
      mirrorPath('ACCB43FF386C8DDB9EE6', 'audio/ogg'),
    );
    expect(mirrorPath('X1', 'application/pdf', 'CNPJ.pdf')).not.toBe(
      mirrorPath('X2', 'application/pdf', 'CNPJ.pdf'),
    );
  });

  it('leaves a clean download name', () => {
    const path = mirrorPath('3A7A15828326C2F9E9F4', 'application/pdf', 'CNPJ.pdf');
    expect(basenameFromUrl(`https://x.supabase.co/storage/v1/object/public/chat-media/${path}`)).toBe('CNPJ.pdf');
  });
});
