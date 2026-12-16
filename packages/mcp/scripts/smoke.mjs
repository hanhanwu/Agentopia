import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = process.env.MCP_SMOKE_URL ?? 'http://127.0.0.1:8080/mcp';
const demo = 'https://agentopia.hanhanwu.com/demo-mcp';
const analysisTarget = process.env.MCP_SMOKE_TARGET ?? demo;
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
  assert.deepEqual(tools.map(tool => tool.name), ['get_trust_score', '3_dimensional_analysis']);
  console.log('MCP initialization and discovery of both tools passed.');
  if (process.argv.includes('--assess')) {
    const result = await client.callTool({
      name: 'get_trust_score',
      arguments: { endpoint: demo },
    }, undefined, { timeout: 150_000 });
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.deepEqual(Object.keys(result.structuredContent), ['trust_score']);
    const score = result.structuredContent.trust_score;
    assert.ok(score === null || (typeof score === 'number' && score >= 0 && score <= 100));
    console.log(JSON.stringify(result.structuredContent));
  }
  if (process.argv.includes('--assess') || process.argv.includes('--analysis')) {
    const analysis = await client.callTool({
      name: '3_dimensional_analysis',
      arguments: { endpoint: analysisTarget },
    }, undefined, { timeout: 150_000 });
    assert.ok(!analysis.isError, JSON.stringify(analysis.content));
    const { dimensions } = analysis.structuredContent;
    assert.deepEqual(Object.keys(dimensions).sort(), ['capability', 'connection', 'security']);
    const text = analysis.content.find(item => item.type === 'text')?.text ?? '';
    const headings = text.split('\n').filter(line => line.startsWith('- '));
    assert.deepEqual(headings, [['Connection', dimensions.connection], ['Capability', dimensions.capability], ['Security', dimensions.security]]
      .map(([name, dimension]) => `- **${name} · ${dimension.score === null ? 'Score unavailable' : `${dimension.score}/100`}**`));
    for (const dimension of Object.values(dimensions)) {
      assert.ok(dimension.score === null || (typeof dimension.score === 'number' && dimension.score >= 0 && dimension.score <= 100));
      for (const key of ['positive_reasons', 'negative_reasons', 'assessment_notes', 'tips']) assert.ok(Array.isArray(dimension[key]));
    }
    const hasGuidance = Object.values(dimensions).some(dimension => dimension.guidance_status === 'available'
      && (dimension.positive_reasons.length > 0 || dimension.negative_reasons.length > 0 || dimension.tips.length > 0));
    if (analysisTarget === demo) assert.ok(hasGuidance, 'The owned demo should return available dimension guidance.');
    console.log(text);
    console.log(JSON.stringify(Object.fromEntries(Object.entries(dimensions).map(([name, dimension]) => [name, {
      score: dimension.score, guidance_status: dimension.guidance_status, tips: dimension.tips.length,
    }]))));
  }
  if (process.argv.includes('--mochi')) {
    assert.match(client.getInstructions(), /Start a fresh assessment only when the user provides a different endpoint/);
    const call = async (name, args, timeout) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
      assert.ok(!result.isError, JSON.stringify(result.content));
      return result;
    };
    const ask = async (name, args) => {
      const result = await call(name, args, 45_000);
      const { session_id, reply } = result.structuredContent;
      assert.ok(session_id.startsWith(`${name}.`));
      assert.ok(reply.trim());
      assert.deepEqual(result.content, [{ type: 'text', text: reply }]);
      return { session_id, reply };
    };
    for (const name of tools.map(tool => tool.name)) {
      const result = await call(name, { endpoint: analysisTarget, enable_mochi: true }, 150_000);
      const { assessment_id, trust_score, dimensions } = result.structuredContent;
      assert.ok(assessment_id.startsWith(`${name}.`));
      assert.ok(result.content.every(item => !item.text?.includes(assessment_id)));
      if (name === 'get_trust_score') assert.ok(trust_score === null || (typeof trust_score === 'number' && trust_score >= 0 && trust_score <= 100));
      else assert.deepEqual(Object.keys(dimensions).sort(), ['capability', 'connection', 'security']);
      const first = await ask(name, { assessment_id, question: 'What does this assessment tell me about Capability?' });
      const next = await ask(name, { endpoint: analysisTarget, session_id: first.session_id, question: 'What does that mean for future behavior?' });
      assert.equal(next.session_id, first.session_id);
      console.log(`${name} Mochi replies:`);
      console.log(first.reply);
      console.log(next.reply);
    }
  }
} finally {
  await client.close();
}
