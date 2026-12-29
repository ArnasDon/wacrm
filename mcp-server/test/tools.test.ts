// ============================================================
// Tool contract tests: what an MCP client (the model) sees and can do.
//
// Each test connects a real MCP Client to the server over the SDK's
// in-memory transport and stubs `fetch`, so no wacrm instance or
// network is needed. The stub records every request, which lets a test
// check that a rejected call never reached the API.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WacrmClient } from '../src/client.js';
import type { Config } from '../src/config.js';
import { registerTools } from '../src/tools/index.js';

const BASE_URL = 'https://crm.example.test';
const API_KEY = 'wacrm_test_key';
const CONTACT_ID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const CONVERSATION_ID = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const BROADCAST_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

interface Recorded {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

type Reply = {
  status?: number;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
};

let requests: Recorded[];
let reply: (req: Recorded) => Reply;

beforeEach(() => {
  requests = [];
  reply = () => ({ status: 200, body: { data: {} } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string, init: RequestInit = {}) => {
      const req: Recorded = {
        method: init.method ?? 'GET',
        url: new URL(String(input)),
        headers: init.headers as Record<string, string>,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      requests.push(req);
      const r = reply(req);
      const text =
        r.raw ?? (r.body === undefined ? '' : JSON.stringify(r.body));
      return new Response(text, {
        status: r.status ?? 200,
        headers: r.headers,
      });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function connect(
  flags: Partial<Pick<Config, 'enableWrites' | 'enableBroadcasts'>> = {}
) {
  const config: Config = {
    baseUrl: BASE_URL,
    apiKey: API_KEY,
    enableWrites: false,
    enableBroadcasts: false,
    ...flags,
  };
  const server = new McpServer({ name: 'wacrm-mcp', version: 'test' });
  registerTools(server, new WacrmClient(config), config);
  const client = new Client({ name: 'test-client', version: 'test' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientTransport),
    server.connect(serverTransport),
  ]);
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  return {
    isError: result.isError === true,
    text: content.map((c) => c.text).join('\n'),
  };
}

describe('tool registration and permission gates', () => {
  it('registers only read-only tools by default', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_broadcast',
      'get_contact',
      'get_conversation',
      'list_contacts',
      'list_conversations',
      'list_messages',
      'whoami',
    ]);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint).toBe(true);
  });

  it('adds write tools, but not send_broadcast, when only writes are enabled', async () => {
    const client = await connect({ enableWrites: true });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'send_message',
        'create_contact',
        'update_contact',
      ])
    );
    expect(names).not.toContain('send_broadcast');
  });

  it('marks send_broadcast destructive when broadcasts are enabled', async () => {
    const client = await connect({
      enableWrites: true,
      enableBroadcasts: true,
    });
    const tool = (await client.listTools()).tools.find(
      (t) => t.name === 'send_broadcast'
    );
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
  });

  it('cannot call a write tool on a read-only server', async () => {
    const client = await connect();
    const res = await call(client, 'send_message', {
      to: '+14155550123',
      text: 'hi',
    });
    expect(res.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe('send_broadcast confirmation gate', () => {
  const broadcast = {
    name: 'July promo',
    template_name: 'promo_july',
    template_language: 'en_US',
    recipients: [{ to: '+14155550123' }, { to: '+14155550124' }],
  };

  it('refuses confirm=false without calling the API', async () => {
    const client = await connect({
      enableWrites: true,
      enableBroadcasts: true,
    });
    const res = await call(client, 'send_broadcast', {
      ...broadcast,
      confirm: false,
    });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('confirm must be true');
    expect(res.text).toContain('2 recipient(s)');
    expect(requests).toHaveLength(0);
  });

  it('rejects a call that omits confirm', async () => {
    const client = await connect({
      enableWrites: true,
      enableBroadcasts: true,
    });
    const res = await call(client, 'send_broadcast', broadcast);
    expect(res.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('sends once with confirm=true and does not forward the confirm flag', async () => {
    reply = () => ({
      status: 202,
      body: {
        data: {
          broadcast_id: BROADCAST_ID,
          status: 'sending',
          accepted: 2,
          rejected: 0,
        },
      },
    });
    const client = await connect({
      enableWrites: true,
      enableBroadcasts: true,
    });
    const res = await call(client, 'send_broadcast', {
      ...broadcast,
      confirm: true,
    });
    expect(res.isError).toBe(false);
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('POST');
    expect(requests[0].url.pathname).toBe('/api/v1/broadcasts');
    expect(requests[0].body).toEqual(broadcast);
  });

  it('rejects an empty or oversized recipient list', async () => {
    const client = await connect({
      enableWrites: true,
      enableBroadcasts: true,
    });
    const many = Array.from({ length: 1001 }, (_, i) => ({
      to: `+1415555${String(i).padStart(4, '0')}`,
    }));
    for (const recipients of [[], many]) {
      const res = await call(client, 'send_broadcast', {
        ...broadcast,
        recipients,
        confirm: true,
      });
      expect(res.isError).toBe(true);
    }
    expect(requests).toHaveLength(0);
  });
});

describe('input validation: bad input is an error, not a silent default', () => {
  it.each([0, 101, 2.5, -1])(
    'list_contacts rejects limit=%s',
    async (limit) => {
      const client = await connect();
      const res = await call(client, 'list_contacts', { limit });
      expect(res.isError).toBe(true);
      expect(res.text).toContain('Input validation error');
      expect(requests).toHaveLength(0);
    }
  );

  it('list_conversations rejects an unknown status', async () => {
    const client = await connect();
    const res = await call(client, 'list_conversations', {
      status: 'archived',
    });
    expect(res.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('create_contact rejects a missing phone and a malformed email', async () => {
    const client = await connect({ enableWrites: true });
    expect(
      (await call(client, 'create_contact', { name: 'Jane' })).isError
    ).toBe(true);
    expect(
      (
        await call(client, 'create_contact', {
          phone: '+14155550123',
          email: 'not-an-email',
        })
      ).isError
    ).toBe(true);
    expect(requests).toHaveLength(0);
  });

  // An empty id builds e.g. `/contacts/`, which Next.js redirects to the
  // `/contacts` list route, so get_contact answered with a page of the
  // account's contacts. "." and ".." collapse the same way when the URL
  // is parsed; the other tools landed on the wrong route. None of these
  // can name a record, so they must fail before any request.
  it.each([
    ['get_contact', 'id'],
    ['get_conversation', 'id'],
    ['get_broadcast', 'id'],
    ['list_messages', 'conversation_id'],
  ])('%s rejects an empty, dot-segment or non-UUID %s', async (tool, field) => {
    const client = await connect();
    for (const bad of ['', '.', '..', 'not-a-uuid', `${CONTACT_ID}/../`]) {
      const res = await call(client, tool, { [field]: bad });
      expect(res.isError, `${tool} ${field}=${JSON.stringify(bad)}`).toBe(true);
    }
    expect(requests).toHaveLength(0);
  });

  it('update_contact rejects an empty id', async () => {
    const client = await connect({ enableWrites: true });
    const res = await call(client, 'update_contact', { id: '', name: 'Jane' });
    expect(res.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  // The client drops empty query values, so an empty filter used to
  // return every row unfiltered.
  it('rejects an empty or malformed filter id instead of dropping the filter', async () => {
    const client = await connect();
    for (const bad of ['', 'vip']) {
      expect(
        (await call(client, 'list_conversations', { contact_id: bad })).isError
      ).toBe(true);
      expect((await call(client, 'list_contacts', { tag: bad })).isError).toBe(
        true
      );
    }
    expect(requests).toHaveLength(0);
  });
});

describe('requests sent to the API', () => {
  it('authenticates with the configured key and keeps ids inside the path segment', async () => {
    const client = await connect();
    await call(client, 'get_contact', { id: CONTACT_ID.toUpperCase() });
    expect(requests).toHaveLength(1);
    expect(requests[0].url.origin).toBe(BASE_URL);
    expect(requests[0].url.pathname).toBe(
      `/api/v1/contacts/${CONTACT_ID.toUpperCase()}`
    );
    expect(requests[0].headers.Authorization).toBe(`Bearer ${API_KEY}`);
  });

  it('passes list filters through as query parameters', async () => {
    reply = () => ({ body: { data: [], meta: { next_cursor: null } } });
    const client = await connect();
    await call(client, 'list_conversations', {
      status: 'open',
      contact_id: CONTACT_ID,
      limit: 5,
      cursor: 'abc',
    });
    const q = requests[0].url.searchParams;
    expect(requests[0].url.pathname).toBe('/api/v1/conversations');
    expect(Object.fromEntries(q)).toEqual({
      status: 'open',
      contact_id: CONTACT_ID,
      limit: '5',
      cursor: 'abc',
    });
  });

  it('sends only the fields the model passed to update_contact', async () => {
    const client = await connect({ enableWrites: true });
    await call(client, 'update_contact', { id: CONTACT_ID, tags: [] });
    expect(requests[0].method).toBe('PATCH');
    expect(requests[0].url.pathname).toBe(`/api/v1/contacts/${CONTACT_ID}`);
    expect(requests[0].body).toEqual({ tags: [] });
  });
});

describe('grounding: tool output matches what the API returned', () => {
  it('get_contact returns the stored record unchanged', async () => {
    const stored = {
      id: CONTACT_ID,
      name: 'Zoë Ångström',
      phone: '+14155550123',
      email: null,
      tags: [{ id: 't1', name: 'vip' }],
    };
    reply = () => ({ body: { data: stored } });
    const client = await connect();
    const res = await call(client, 'get_contact', { id: CONTACT_ID });
    expect(res.isError).toBe(false);
    expect(JSON.parse(res.text)).toEqual({ data: stored });
  });

  it('list_messages returns the page and its next_cursor', async () => {
    const page = [
      { id: 'm2', direction: 'inbound', status: 'read', content: 'Thanks' },
      {
        id: 'm1',
        direction: 'outbound',
        status: 'delivered',
        content: 'Your order shipped',
      },
    ];
    reply = () => ({ body: { data: page, meta: { next_cursor: 'next-1' } } });
    const client = await connect();
    const res = await call(client, 'list_messages', {
      conversation_id: CONVERSATION_ID,
      limit: 2,
    });
    expect(requests[0].url.pathname).toBe(
      `/api/v1/conversations/${CONVERSATION_ID}/messages`
    );
    expect(JSON.parse(res.text)).toEqual({ data: page, next_cursor: 'next-1' });
  });

  it('reports a null next_cursor on the last page', async () => {
    reply = () => ({ body: { data: [] } });
    const client = await connect();
    const res = await call(client, 'list_contacts', {});
    expect(JSON.parse(res.text)).toEqual({ data: [], next_cursor: null });
  });
});

describe('API errors reach the model as errors', () => {
  it('surfaces the envelope code and message', async () => {
    reply = () => ({
      status: 404,
      body: { error: { code: 'not_found', message: 'Contact not found' } },
    });
    const client = await connect();
    const res = await call(client, 'get_contact', { id: CONTACT_ID });
    expect(res).toEqual({
      isError: true,
      text: 'wacrm API error [not_found]: Contact not found',
    });
  });

  it('includes Retry-After on a rate limit', async () => {
    reply = () => ({
      status: 429,
      body: { error: { code: 'rate_limited', message: 'Too many requests' } },
      headers: { 'Retry-After': '30' },
    });
    const client = await connect();
    const res = await call(client, 'whoami');
    expect(res.isError).toBe(true);
    expect(res.text).toContain('[rate_limited]');
    expect(res.text).toContain('retry after 30s');
  });

  it('reports a missing scope as forbidden', async () => {
    reply = () => ({
      status: 403,
      body: {
        error: {
          code: 'forbidden',
          message: 'API key lacks scope contacts:write',
        },
      },
    });
    const client = await connect({ enableWrites: true });
    const res = await call(client, 'create_contact', { phone: '+14155550123' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('[forbidden]');
  });

  it('reports a network failure without leaking the API key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connect ECONNREFUSED');
      })
    );
    const client = await connect();
    const res = await call(client, 'whoami');
    expect(res.isError).toBe(true);
    expect(res.text).toContain('[network_error]');
    expect(res.text).not.toContain(API_KEY);
  });

  // A 2xx that is not a wacrm `{ data }` envelope usually means
  // WACRM_BASE_URL points at the wrong thing (a login proxy, a static
  // site, another service). The model must not read it as a result.
  it.each([
    ['an HTML page', { raw: '<!doctype html><title>Sign in</title>' }],
    ['JSON without data', { body: { ok: true } }],
    ['an empty body', { raw: '' }],
  ])('treats a 2xx with %s as an error', async (_label, r) => {
    reply = () => ({ status: 200, ...r });
    const client = await connect();
    const res = await call(client, 'get_contact', { id: CONTACT_ID });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('[invalid_response]');
  });
});
