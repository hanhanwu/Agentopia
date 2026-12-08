import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RateLimitError } from 'agentopia-trust-sdk';
import { createServer } from '../dist/server.js';

async function connected(t, assess) {
  const server = createServer({ assess });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  return client;
}

test('initializes and advertises exactly get_trust_score without collecting', async t => {
  const client = await connected(t, () => { throw new Error('Discovery must not assess'); });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['get_trust_score']);
  assert.deepEqual(tools[0].inputSchema.required, ['endpoint']);
  assert.equal(tools[0].annotations.readOnlyHint, false);
});

for (const score of [83.8, 0, null]) {
  test(`returns only the trust score and preserves ${score}`, async t => {
    let calls = 0;
    const client = await connected(t, async (endpoint, options) => {
      calls++;
      assert.equal(endpoint, 'https://example.com/mcp');
      assert.ok(options.signal instanceof AbortSignal);
      return { toJSON: () => ({ trust_score: score }) };
    });
    const result = await client.callTool({ name: 'get_trust_score', arguments: { endpoint: 'https://example.com/mcp' } });
    assert.deepEqual(result.structuredContent, { trust_score: score });
    assert.deepEqual(JSON.parse(result.content[0].text), { trust_score: score });
    assert.equal(result.isError, undefined);
    assert.equal(calls, 1);
  });
}

test('rejects invalid endpoint inputs before calling the backend', async t => {
  let calls = 0;
  const client = await connected(t, async () => { calls++; });
  for (const endpoint of ['http://example.com/mcp', 'https://user:secret@example.com/mcp', 'https://example.com/mcp#fragment', 'invalid']) {
    const result = await client.callTool({ name: 'get_trust_score', arguments: { endpoint } });
    assert.equal(result.isError, true);
  }
  assert.equal(calls, 0);
});

test('returns rate limiting as an MCP tool error without retrying', async t => {
  let calls = 0;
  const client = await connected(t, async () => { calls++; throw new RateLimitError(2); });
  const result = await client.callTool({ name: 'get_trust_score', arguments: { endpoint: 'https://example.com/mcp' } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /after 2 seconds/);
  assert.equal(calls, 1);
});

test('does not expose internal error messages', async t => {
  const client = await connected(t, async () => { throw new Error('private-token-and-upstream-body'); });
  const result = await client.callTool({ name: 'get_trust_score', arguments: { endpoint: 'https://example.com/mcp' } });
  assert.equal(result.isError, true);
  assert.doesNotMatch(JSON.stringify(result), /private-token/);
});
