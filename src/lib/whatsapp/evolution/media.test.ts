import { describe, expect, it, vi } from 'vitest';
import { EvolutionClient } from './client';
import { decodeEvolutionDataUrl, getEvolutionMediaUrl } from './media';

describe('getEvolutionMediaUrl', () => {
  it('fetches media with the instance key and returns a data URL', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ base64: 'QUJD', mimetype: 'image/jpeg' }),
          { status: 201 }
        )
      );
    const client = new EvolutionClient({
      baseUrl: 'https://evo.example.com',
      globalApiKey: 'g',
      fetch: fetchMock,
    });
    const res = await getEvolutionMediaUrl(
      { mediaId: 'evo.wacrm-abc.M1', accessToken: 'inst-key' },
      client
    );
    expect(res).toEqual({
      url: 'data:image/jpeg;base64,QUJD',
      mimeType: 'image/jpeg',
      fileSize: 3,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      'https://evo.example.com/chat/getBase64FromMediaMessage/wacrm-abc'
    );
    expect((init?.headers as Record<string, string>).apikey).toBe('inst-key');
  });

  it('fails clearly without a client or with a bad id', async () => {
    await expect(
      getEvolutionMediaUrl(
        { mediaId: 'evo.wacrm-abc.M1', accessToken: 'k' },
        null
      )
    ).rejects.toThrow('not configured');
    await expect(
      getEvolutionMediaUrl({ mediaId: '123', accessToken: 'k' }, null)
    ).rejects.toThrow('Invalid');
  });
});

describe('decodeEvolutionDataUrl', () => {
  it('decodes data URLs and ignores everything else', () => {
    const decoded = decodeEvolutionDataUrl('data:image/png;base64,QUJD');
    expect(decoded?.contentType).toBe('image/png');
    expect(decoded?.buffer.toString()).toBe('ABC');
    expect(decodeEvolutionDataUrl('https://lookaside.fbsbx.com/x')).toBeNull();
  });
});
