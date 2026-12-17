// The built server over stdio, against a local stand-in for the CRM API.
// Run with `npm test`.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { DEFAULT_TIMEOUT_MS, WacrmClient } from '../dist/client.js';

const ENTRY = fileURLToPath(new URL('../dist/index.js', import.meta.url));

/** Requests the API received, and how it answers them. */
let requests;
let answer;
let api;
let baseUrl;

before(async () => {
  api = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({
      method: req.method,
      url: req.url,
      key: req.headers.authorization,
      idempotencyKey: req.headers['idempotency-key'],
      body: body ? JSON.parse(body) : undefined,
    });
    answer(res);
  }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  baseUrl = `http://127.0.0.1:${api.address().port}`;
});
after(() => {
  api.closeAllConnections();
  api.close();
});
beforeEach(() => {
  requests = [];
  answer = (res) => res.end(JSON.stringify({ data: { ok: true } }));
});

async function connect(t, env = {}) {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [ENTRY],
      env: { WACRM_BASE_URL: baseUrl, WACRM_API_KEY: 'wacrm_live_test', ...env },
      stderr: 'ignore',
    }),
  );
  t.after(() => client.close());
  return client;
}
const WRITES = { WACRM_ENABLE_WRITES: 'true', WACRM_ENABLE_BROADCASTS: 'true' };
const names = async (client) => (await client.listTools()).tools.map((tool) => tool.name).sort();

test('only read tools exist until writes are enabled', async (t) => {
  const reads = [
    'get_broadcast',
    'get_contact',
    'get_conversation',
    'list_contacts',
    'list_conversations',
    'list_messages',
    'whoami',
  ];
  assert.deepEqual(await names(await connect(t)), reads);
  assert.deepEqual(
    await names(await connect(t, WRITES)),
    [...reads, 'create_contact', 'send_broadcast', 'send_message', 'update_contact'].sort(),
  );
});

test('every tool publishes the arguments it takes', async (t) => {
  const { tools } = await (await connect(t, WRITES)).listTools();
  const schema = (name) => tools.find((tool) => tool.name === name).inputSchema;
  assert.deepEqual(schema('list_conversations').properties.status.enum, ['open', 'pending', 'closed']);
  assert.deepEqual(schema('create_contact').required, ['phone']);
  assert.deepEqual([...schema('send_broadcast').required].sort(), [
    'confirm',
    'name',
    'recipients',
    'template_language',
    'template_name',
  ]);
  for (const tool of tools) {
    for (const [arg, property] of Object.entries(tool.inputSchema.properties ?? {})) {
      if (['name', 'email', 'company'].includes(arg)) continue;
      assert.ok(property.description, `${tool.name}.${arg} has no description`);
    }
  }
});

test('a read tool calls the API with the key and returns its data', async (t) => {
  const client = await connect(t);
  answer = (res) => res.end(JSON.stringify({ data: [{ id: 'c1' }], meta: { next_cursor: 'abc' } }));
  const result = await client.callTool({ name: 'list_contacts', arguments: { search: 'Ana', limit: 5 } });
  assert.deepEqual(JSON.parse(result.content[0].text), { data: [{ id: 'c1' }], next_cursor: 'abc' });
  assert.deepEqual(requests, [
    { method: 'GET', url: '/api/v1/contacts?search=Ana&limit=5', key: 'Bearer wacrm_live_test', idempotencyKey: undefined, body: undefined },
  ]);
});

test('an API error reaches the model with its code', async (t) => {
  const client = await connect(t);
  answer = (res) => {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: { code: 'forbidden', message: "missing the 'broadcasts:read' scope" } }));
  };
  const result = await client.callTool({ name: 'get_broadcast', arguments: { id: 'b1' } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /\[forbidden\].*broadcasts:read/);
});

test('arguments outside the schema never reach the API', async (t) => {
  const client = await connect(t, WRITES);
  const result = await client.callTool({ name: 'list_conversations', arguments: { status: 'foo' } });
  assert.equal(result.isError, true);
  assert.deepEqual(requests, []);
});

test('a broadcast needs an explicit confirmation', async (t) => {
  const client = await connect(t, WRITES);
  const args = { name: 'n', template_name: 't', template_language: 'es', recipients: [{ to: '+51987000001' }] };
  const refused = await client.callTool({ name: 'send_broadcast', arguments: { ...args, confirm: false } });
  assert.equal(refused.isError, true);
  assert.deepEqual(requests, []);
  await client.callTool({ name: 'send_broadcast', arguments: { ...args, confirm: true } });
  assert.deepEqual(requests[0].body, args);
});

test('the idempotency key travels as a header, never in the body', async (t) => {
  const client = await connect(t, WRITES);
  const message = { to: '+14155550123', type: 'text', text: 'hi' };
  await client.callTool({
    name: 'send_message',
    arguments: { ...message, idempotency_key: 'message-1' },
  });
  const broadcast = {
    name: 'b',
    template_name: 't',
    template_language: 'en_US',
    recipients: [{ to: '+14155550123' }],
  };
  await client.callTool({
    name: 'send_broadcast',
    arguments: { ...broadcast, confirm: true, idempotency_key: 'broadcast-1' },
  });
  await client.callTool({ name: 'send_message', arguments: message });
  assert.deepEqual(
    requests.map(({ idempotencyKey, body }) => ({ idempotencyKey, body })),
    [
      { idempotencyKey: 'message-1', body: message },
      { idempotencyKey: 'broadcast-1', body: broadcast },
      { idempotencyKey: undefined, body: message },
    ],
  );
});

test('create_contact says what happens to a contact that already exists', async (t) => {
  const { tools } = await (await connect(t, WRITES)).listTools();
  const { description } = tools.find((tool) => tool.name === 'create_contact');
  assert.doesNotMatch(description, /returned unchanged/);
  assert.match(description, /its fields are unchanged and any tags are added/);
});

const silent = {
  'does not answer': () => {},
  'stops halfway through the body': (res) => res.write('{"data":'),
};
for (const [label, respond] of Object.entries(silent)) {
  test(`gives up on an API that ${label}`, { timeout: 5_000 }, async () => {
    answer = respond;
    const client = new WacrmClient({ baseUrl, apiKey: 'k', timeoutMs: 100 });
    await assert.rejects(client.me(), (error) => {
      assert.equal(error.code, 'timeout');
      assert.doesNotMatch(error.message, /may have been/);
      return true;
    });
    // A write that timed out may have happened: the model must not repeat it.
    await assert.rejects(client.sendMessage({ to: 'x' }), { code: 'timeout', message: /may have been/ });
  });
}

test('waits longer for a broadcast, which saves every recipient first', async () => {
  answer = (res) => setTimeout(() => res.end('{"data":{"broadcast_id":"b1"}}'), 250);
  const client = new WacrmClient({ baseUrl, apiKey: 'k', timeoutMs: 150 });
  assert.deepEqual((await client.sendBroadcast({})).data, { broadcast_id: 'b1' });
});

test('waits 30 seconds by default', () => assert.equal(DEFAULT_TIMEOUT_MS, 30_000));
