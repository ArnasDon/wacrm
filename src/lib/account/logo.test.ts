import { describe, expect, it } from 'vitest';

import { sniffLogoType } from './logo';

const bytes = (...b: number[]) => new Uint8Array(b);

describe('sniffLogoType', () => {
  it('recognises PNG', () => {
    expect(sniffLogoType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toEqual({
      mime: 'image/png',
      ext: 'png',
    });
  });

  it('recognises JPEG', () => {
    expect(sniffLogoType(bytes(0xff, 0xd8, 0xff, 0xe0))).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
  });

  it('recognises WebP', () => {
    const riff = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50];
    expect(sniffLogoType(bytes(...riff))).toEqual({ mime: 'image/webp', ext: 'webp' });
  });

  it('rejects SVG, GIF, HTML and truncated input', () => {
    const enc = new TextEncoder();
    expect(sniffLogoType(enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffLogoType(enc.encode('GIF89a'))).toBeNull();
    expect(sniffLogoType(enc.encode('<html><script>'))).toBeNull();
    expect(sniffLogoType(bytes(0x89, 0x50))).toBeNull();
    expect(sniffLogoType(bytes())).toBeNull();
    // RIFF but not WEBP (e.g. a WAV file)
    expect(sniffLogoType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBeNull();
  });
});
