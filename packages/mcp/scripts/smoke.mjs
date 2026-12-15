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
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['3_dimensional_analysis', 'get_trust_score']);
  console.log('MCP initialization and discovery of both tools passed.');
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

    const analysis = await client.callTool({
      name: '3_dimensional_analysis',
      arguments: { endpoint: 'https://agentopia.hanhanwu.com/demo-mcp' },
    }, undefined, { timeout: 150_000 });
    assert.ok(!analysis.isError, JSON.stringify(analysis.content));
    const { dimensions } = analysis.structuredContent;
    assert.deepEqual(Object.keys(dimensions).sort(), ['capability', 'connection', 'security']);
    for (const dimension of Object.values(dimensions)) {
      assert.ok(dimension.score === null || (typeof dimension.score === 'number' && dimension.score >= 0 && dimension.score <= 100));
      for (const key of ['positive_reasons', 'negative_reasons', 'assessment_notes', 'tips']) assert.ok(Array.isArray(dimension[key]));
    }
    const hasGuidance = Object.values(dimensions).some(dimension => dimension.guidance_status === 'available'
      && (dimension.positive_reasons.length > 0 || dimension.negative_reasons.length > 0 || dimension.tips.length > 0));
    assert.ok(hasGuidance, 'The owned demo should return available dimension guidance.');
    console.log(JSON.stringify(analysis.structuredContent));
  }
} finally {
  await client.close();
}
