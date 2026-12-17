import { describe, it, expect } from 'vitest';
import { isPrivateOrReservedIp, isDeliverableUrl } from './ssrf';

describe('isPrivateOrReservedIp', () => {
  it('flags loopback / private / link-local / CGNAT IPv4', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1', // CGNAT
      '0.0.0.0',
    ]) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
  });

  it('allows public IPv4', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '93.184.216.34']) {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    }
  });

  it('flags loopback / ULA / link-local IPv6 and IPv4-mapped privates', () => {
    for (const ip of ['::1', 'fe80::1', 'fc00::1', 'fd12::34', '::ffff:127.0.0.1']) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('flags every other IPv4 special-purpose range (RFC 6890)', () => {
    for (const ip of [
      '192.0.0.1', // IETF protocol assignments
      '192.0.2.5', // TEST-NET-1
      '192.88.99.1', // 6to4 relay anycast
      '198.18.0.1', // benchmarking
      '198.19.255.255',
      '198.51.100.7', // TEST-NET-2
      '203.0.113.7', // TEST-NET-3
      '224.0.0.1', // multicast
      '240.0.0.1', // reserved
      '255.255.255.255', // broadcast
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
    for (const ip of ['192.0.1.1', '198.17.255.255', '198.20.0.1', '223.255.255.255']) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false);
    }
  });

  it('accepts only global unicast IPv6, however the address is written', () => {
    for (const ip of [
      '::',
      'fe80::1%eth0', // with a zone id
      'febf::1',
      'ff02::1', // multicast
      '100::1', // discard-only
      '2001:db8::1', // documentation
      '3fff::1', // documentation
      '2001:20::1', // ORCHIDv2
      '5f00::1', // segment routing
      '[::1]', // bracketed, as a URL carries it
      '::FFFF:7F00:1',
      '64:ff9b:1::1',
      '2002:808:808::', // transition encodings are never a direct target
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
    for (const ip of ['2001:4860:4860::8888', '2a00:1450:4003:80f::200e', '[2606:4700::1111]']) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false);
    }
  });

  it('fails closed on anything that is not an address', () => {
    for (const ip of ['', 'not-an-ip', '1.2.3', '1.2.3.4.5', '256.1.1.1', 'gg::1', '::1::2']) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
  });
});

describe('isDeliverableUrl', () => {
  it('rejects literal private IPs and internal names without DNS', async () => {
    expect(await isDeliverableUrl('https://127.0.0.1/hook')).toBe(false);
    expect(await isDeliverableUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(await isDeliverableUrl('https://[::1]/hook')).toBe(false);
    expect(await isDeliverableUrl('https://localhost/hook')).toBe(false);
    expect(await isDeliverableUrl('https://foo.internal/hook')).toBe(false);
  });

  it('rejects a malformed URL', async () => {
    expect(await isDeliverableUrl('not a url')).toBe(false);
  });

  // Through the URL on purpose: its parser rewrites the address, and the
  // rule has to hold for whatever spelling comes out.
  it.each([
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[::ffff:10.0.0.5]/',
    'https://[::ffff:127.0.0.1]/x.png',
    'http://[::ffff:0:127.0.0.1]/',
    'http://[64:ff9b::169.254.169.254]/',
    'http://[2002:7f00:1::]/',
    'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/',
    'http://[::127.0.0.1]/',
    'http://[fe80::1]/',
    'http://[fd00::1]/',
    'http://192.0.0.1/',
    'http://198.18.0.1/',
    'http://224.0.0.1/',
    'http://255.255.255.255/',
    'http://240.0.0.1/',
    'http://localhost./',
    'http://127.0.0.1./',
    'http://foo.localhost/',
    'http://x.internal./',
  ])('rejects the non-public destination %s', async (url) => {
    expect(await isDeliverableUrl(url)).toBe(false);
  });

  it('allows a literal public IP', async () => {
    expect(await isDeliverableUrl('https://8.8.8.8/hook')).toBe(true);
    expect(await isDeliverableUrl('http://1.1.1.1/')).toBe(true);
    expect(await isDeliverableUrl('https://[2606:4700:4700::1111]/hook')).toBe(true);
  });
});
