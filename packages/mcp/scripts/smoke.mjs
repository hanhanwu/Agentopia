import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = process.env.MCP_SMOKE_URL ?? 'http://127.0.0.1:8080/mcp';
const client = new Client({ name: 'agentopia-release-check', version: '0.1.0' });
let requestInit;
if (process.argv.includes('--mcpize-auth')) {
  // Use the locally signed-in CLI session without printing or persisting its token.
  const { getValidToken } = await import('../node_modules/mcpize/dist/lib/auth.js');
  const token = await getValidToken();
  assert.ok(token, 'Sign in with mcpize login first.');
  requestInit = { headers: { Authorization: `Bearer ${token}` } };
}
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['get_trust_score']);
  console.log('MCP initialization and single-tool discovery passed.');
  if (process.argv.includes('--assess')) {
    const result = await client.callTool({
      name: 'get_trust_score',
      arguments: { endpoint: 'https://agentopia.hanhanwu.com/demo-mcp' },
    }, undefined, { timeout: 150_000 });
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.deepEqual(Object.keys(result.structuredContent), ['trust_score']);
    const score = result.structuredContent.trust_score;
    assert.ok(score === null || (typeof score === 'number' && score >= 0 && score <= 100));
    console.log(JSON.stringify(result.structuredContent));
  }
} finally {
  await client.close();
}
