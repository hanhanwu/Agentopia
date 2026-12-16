import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RateLimitError } from 'agentopia-trust-sdk';
import { createServer } from '../dist/server.js';

async function connected(t, assess, fetcher = () => { throw new Error('Unexpected website request'); }, diagnostic) {
  const server = createServer({ assess }, fetcher, diagnostic);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  return client;
}

test('advertises two tools with built-in Mochi follow-ups without collecting', async t => {
  const client = await connected(t, () => { throw new Error('Discovery must not assess'); });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['get_trust_score', '3_dimensional_analysis']);
  assert.match(client.getInstructions(), /Start a fresh assessment only when the user provides a different endpoint/);
  for (const tool of tools) {
    assert.match(tool.description, /Wait for their answer before calling a tool/);
    assert.match(tool.description, /send endpoint and enable_mochi: true, with no question/);
    assert.match(tool.description, /use Mochi for every follow-up about that endpoint/);
    assert.match(tool.description, /Call the tool that produced the assessment/);
    assert.match(tool.description, /Show only Mochi’s reply/);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['assessment_id', 'enable_mochi', 'endpoint', 'question', 'session_id']);
    assert.equal(tool.annotations.readOnlyHint, false);
  }
});

test('both tools ask for a missing endpoint without starting an assessment', async t => {
  let calls = 0;
  const client = await connected(t, async () => { calls++; }, async () => { calls++; });
  for (const name of ['get_trust_score', '3_dimensional_analysis']) {
    for (const args of [{}, { enable_mochi: true }, { question: 'How can I improve?' }]) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true);
      assert.deepEqual(result.content, [{ type: 'text', text: 'What is the public HTTPS endpoint of the MCP server you want to assess?' }]);
    }
  }
  assert.equal(calls, 0);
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
  const client = await connected(t, async () => { calls++; }, async () => { calls++; });
  for (const name of ['get_trust_score', '3_dimensional_analysis']) {
    for (const endpoint of ['http://example.com/mcp', 'https://user:secret@example.com/mcp', 'https://example.com/mcp#fragment', 'invalid']) {
      const result = await client.callTool({ name, arguments: { endpoint } });
      assert.equal(result.isError, true);
    }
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

const target = 'https://example.com/mcp';
const exportId = 'd4d18973-c2eb-473e-b7c0-7700b6235ce3';
const mochiSession = '48d55938-6801-4d37-a802-e418680a4a09';
const display = score => ({
  score, ratio: (score ?? 0) / 100, maximum: 100, color: '#61c7ff',
  rating: score === null ? null : score === 0 ? 'Poor' : 'Good',
});

function report(status, withRuntime = true) {
  const card = (score, dynamic_status, guidance_status = 'available', fields = {}) => ({
    score_display: display(score), dynamic_status, guidance_status, blocked: false,
    positive_reasons: [], negative_reasons: [], assessment_notes: [], tips: [], ...fields,
  });
  const overall = display(55);
  return { schema_version: '2.0', report: {
    subject: { endpoint: target }, export_id: exportId, status: 'partial', explanations_status: status,
    summary: { passed_rules: 1, failed_rules: 1, skipped_rules: 0, unknown_rules: 0 },
    presentation: { score_display: overall, tips_version: '1.0', tips_gain: 0,
      passed: [], failed: [], tips: [], passed_empty: '', failed_empty: '', tips_empty: '' },
    v23: { version: '2.3', modes: {
      static: { score_display: overall, dimensions: {
        connection: card(55, 'not_selected', 'available', { positive_reasons: ['The endpoint responded.'] }),
        interaction: card(60, 'not_selected'), security: card(50, 'not_selected'),
      } },
      combined: { score_display: overall, dimensions: {
        connection: card(0, withRuntime ? 'partial' : 'unavailable', status === 'complete' ? 'available' : 'pending', {
          negative_reasons: status === 'complete' ? ['The tool listing did not finish.'] : [],
          tips: ['Verify that clients can list the tools.'],
          ...(status === 'complete' ? { tips_gain: 4, tip_estimated_gains: [4] } : {}),
          raw_evidence: 'private-evidence',
        }),
        interaction: card(75, 'static_only', 'available', { positive_reasons: ['The tools describe what they do.'] }),
        security: card(null, 'unavailable', 'unavailable', { assessment_notes: ['More evidence is needed.'] }),
      } },
    } },
  } };
}

const callAnalysis = client => client.callTool({ name: '3_dimensional_analysis', arguments: { endpoint: target } });
const unexpectedScore = () => { throw new Error('Dimension analysis must use the website assessment'); };

test('records an upstream assessment failure without a score fallback or sensitive inputs', async t => {
  const diagnostics = [];
  let calls = 0;
  const client = await connected(t, unexpectedScore, async () => {
    calls++;
    return new Response('private upstream body', { status: 502 });
  }, (event, details) => diagnostics.push({ event, ...details }));
  const result = await callAnalysis(client);
  assert.equal(result.isError, true);
  assert.equal(calls, 1);
  assert.deepEqual(diagnostics, [
    { event: 'tool_started', tool: '3_dimensional_analysis' },
    { event: 'tool_failed', tool: '3_dimensional_analysis', phase: 'assessment', reason: 'upstream_http', status: 502 },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /private upstream body/);
});

test('uses the website assessment once and returns guidance from the same saved report', async t => {
  const requests = [];
  const client = await connected(t, unexpectedScore, async (url, init) => {
    assert.equal(url.origin, 'https://agentopia.hanhanwu.com');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    requests.push([url.pathname, JSON.parse(init.body)]);
    return Response.json(report(requests.length === 1 ? 'pending' : 'complete'));
  });
  const result = await callAnalysis(client);
  assert.equal(result.isError, undefined);
  assert.deepEqual(requests, [
    ['/api/trust-score/v1', { type: 'mcp', identifier: target, defer_explanations: true }],
    ['/api/trust-score/v1/explanations', { export_id: exportId }],
  ]);
  const { dimensions } = result.structuredContent;
  assert.deepEqual(dimensions.connection, {
    score: 0, positive_reasons: [], negative_reasons: ['The tool listing did not finish.'],
    assessment_notes: [], tips: ['Verify that clients can list the tools.'], estimated_overall_gain: 4,
    guidance_status: 'available',
  });
  assert.equal(dimensions.capability.score, 75);
  assert.deepEqual(dimensions.capability.positive_reasons, ['The tools describe what they do.']);
  assert.equal(dimensions.security.score, null);
  assert.deepEqual(dimensions.security.assessment_notes, ['More evidence is needed.']);
  assert.deepEqual(result.content, [{ type: 'text', text: [
    '- **Connection · 0/100**',
    '  - The tool listing did not finish.',
    '  - **Improvement tips (estimated overall gain +4 pts)**',
    '    - Verify that clients can list the tools.',
    '- **Capability · 75/100**',
    '  - The tools describe what they do.',
    '- **Security · Score unavailable**',
    '  - More evidence is needed.',
    '  - Some guidance is unavailable.',
  ].join('\n') }]);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(`${exportId}|private-evidence|interaction|static|combined`));
});

test('returns the website fallback score selection when runtime evidence is unavailable', async t => {
  const client = await connected(t, unexpectedScore, async () => Response.json(report('complete', false)));
  const result = await callAnalysis(client);
  const { connection, capability, security } = result.structuredContent.dimensions;
  assert.deepEqual([connection.score, capability.score, security.score], [55, 60, 50]);
  assert.deepEqual(connection.positive_reasons, ['The endpoint responded.']);
  assert.equal(result.content[0].text, [
    '- **Connection · 55/100**',
    '  - The endpoint responded.',
    '- **Capability · 60/100**',
    '- **Security · 50/100**',
  ].join('\n'));
});

test('keeps Markdown-like guidance as plain text inside its dimension', async t => {
  const upstream = report('complete', false);
  const reason = 'The catalog includes [tool](https://example.com).\n- **Another item**';
  upstream.report.v23.modes.static.dimensions.connection.positive_reasons = [reason];
  const client = await connected(t, unexpectedScore, async () => Response.json(upstream));
  const result = await callAnalysis(client);
  assert.deepEqual(result.structuredContent.dimensions.connection.positive_reasons, [reason]);
  assert.equal(result.content[0].text.split('\n').filter(line => line.startsWith('- ')).length, 3);
  assert.ok(result.content[0].text.includes('  - The catalog includes \\[tool\\](https://example.com). - \\*\\*Another item\\*\\*'));
});

for (const failure of ['timeout', 'changed score']) {
  test(`keeps scores and available guidance after explanation polling fails with ${failure}`, async t => {
    let calls = 0;
    const diagnostics = [];
    const client = await connected(t, unexpectedScore, async url => {
      calls++;
      if (!url.pathname.endsWith('/explanations')) return Response.json(report('pending'));
      if (failure === 'timeout') throw new DOMException('Request timed out', 'TimeoutError');
      const changed = report('complete');
      changed.report.v23.modes.combined.dimensions.connection.score_display = display(55);
      return Response.json(changed);
    }, (event, details) => diagnostics.push({ event, ...details }));
    const result = await callAnalysis(client);
    const { connection, capability } = result.structuredContent.dimensions;
    assert.equal(connection.score, 0);
    assert.equal(connection.guidance_status, 'unavailable');
    assert.deepEqual(connection.tips, ['Verify that clients can list the tools.']);
    assert.deepEqual(connection.negative_reasons, []);
    assert.equal(capability.guidance_status, 'available');
    assert.equal(calls, 2);
    assert.deepEqual(diagnostics[1], {
      event: 'guidance_failed', tool: '3_dimensional_analysis', phase: 'explanations',
      reason: failure === 'timeout' ? 'timeout' : 'request_failed',
    });
    assert.equal(diagnostics[2].event, 'tool_completed');
  });
}

const callMochi = (client, args, name = 'get_trust_score') => client.callTool({ name, arguments: args });
const chatPath = '/api/trust-score/v1/chat';

for (const [tool, assessmentPath] of [
  ['get_trust_score', '/api/trust-score/v1/scores'],
  ['3_dimensional_analysis', '/api/trust-score/v1'],
]) {
  test(`${tool} keeps Mochi on the original assessment until the endpoint changes`, async t => {
    const requests = [];
    const dim = { score: 0, dynamic_status: 'unavailable' };
    const differentEndpoint = 'https://another.example/mcp';
    const client = await connected(t, unexpectedScore, async (url, init) => {
      assert.equal(url.origin, 'https://agentopia.hanhanwu.com');
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      const body = JSON.parse(init.body);
      requests.push([url.pathname, body]);
      if (url.pathname === '/api/trust-score/v1/scores') return Response.json({
        schema_version: '3.0', scoring_version: '2.3', subject: { endpoint: body.identifier }, assessed_at: '2026-12-15T00:00:00.000Z',
        dynamic_evidence_source: 'retained', mode: 'static', score: 0,
        dimensions: { connection: dim, interaction: dim, security: dim }, export_id: exportId,
      });
      if (url.pathname !== chatPath) {
        const data = report('complete');
        data.report.subject.endpoint = body.identifier;
        return Response.json(data);
      }
      return Response.json({ session_id: mochiSession, reply: body.message ? `About: ${body.message}` : 'Greeting', internal: 'private' });
    });
    const assessment = await callMochi(client, { endpoint: target, enable_mochi: true }, tool);
    const assessmentId = assessment.structuredContent.assessment_id;
    assert.ok(assessmentId.startsWith(`${tool}.`));
    assert.doesNotMatch(assessment.content[0].text, new RegExp(exportId));
    if (tool === 'get_trust_score') assert.equal(assessment.structuredContent.trust_score, 0);
    const otherTool = tool === 'get_trust_score' ? '3_dimensional_analysis' : 'get_trust_score';
    const misplaced = await callMochi(client, { assessment_id: assessmentId, question: 'How did Capability do?' }, otherTool);
    assert.equal(misplaced.isError, true);
    assert.ok(misplaced.content[0].text.includes(tool));
    const first = await callMochi(client, { assessment_id: assessmentId, question: '  How did Capability do?  ' }, tool);
    const sessionId = first.structuredContent.session_id;
    const misplacedSession = await callMochi(client, { session_id: sessionId, question: 'Why?' }, otherTool);
    assert.equal(misplacedSession.isError, true);
    assert.ok(misplacedSession.content[0].text.includes(tool));
    const next = await callMochi(client, { endpoint: target, session_id: sessionId, question: 'What should I improve?' }, tool);
    const changed = await callMochi(client, { endpoint: differentEndpoint, session_id: sessionId, question: 'How about this endpoint?' }, tool);
    assert.equal(changed.structuredContent.reply, undefined);
    assert.notEqual(changed.structuredContent.assessment_id, assessmentId);
    const assessmentBody = identifier => ({ type: 'mcp', identifier, ...(tool === 'get_trust_score'
      ? { retain_for_mochi: true } : { defer_explanations: true }) });
    assert.deepEqual(requests, [
      [assessmentPath, assessmentBody(target)],
      [chatPath, { export_id: exportId }],
      [chatPath, { session_id: mochiSession, message: 'How did Capability do?' }],
      [chatPath, { session_id: mochiSession, message: 'What should I improve?' }],
      [assessmentPath, assessmentBody(differentEndpoint)],
    ]);
    assert.ok(sessionId.startsWith(`${tool}.`));
    for (const [result, message] of [[first, 'How did Capability do?'], [next, 'What should I improve?']]) {
      const reply = `About: ${message}`;
      assert.deepEqual(result.structuredContent, { session_id: sessionId, reply });
      assert.deepEqual(result.content, [{ type: 'text', text: reply }]);
    }
  });
}

test('a regular score skips Mochi until a follow-up without a saved reference', async t => {
  let scoreCalls = 0;
  const requests = [];
  const client = await connected(t, async () => {
    scoreCalls++;
    return { toJSON: () => ({ trust_score: 55 }) };
  }, async (url, init) => {
    requests.push([url.pathname, JSON.parse(init.body)]);
    return url.pathname === chatPath
      ? Response.json({ session_id: mochiSession, reply: 'Mochi’s answer.' })
      : Response.json(report('pending'));
  });
  const score = await callMochi(client, { endpoint: target });
  assert.deepEqual(score.structuredContent, { trust_score: 55 });
  assert.deepEqual(requests, []);
  const result = await callMochi(client, { endpoint: target, question: 'What can I improve?' });
  assert.equal(scoreCalls, 1);
  assert.equal(result.structuredContent.reply, 'Mochi’s answer.');
  assert.ok(result.structuredContent.session_id.startsWith('get_trust_score.'));
  assert.deepEqual(requests, [
    ['/api/trust-score/v1', { type: 'mcp', identifier: target, defer_explanations: true }],
    [chatPath, { export_id: exportId }],
    [chatPath, { session_id: mochiSession, message: 'What can I improve?' }],
  ]);
});

test('validates the question and references before contacting the website', async t => {
  let calls = 0;
  const client = await connected(t, unexpectedScore, async () => { calls++; });
  for (const args of [
    { question: 'Why?' },
    { endpoint: target, session_id: mochiSession, question: 'Why?' },
    { assessment_id: exportId, session_id: mochiSession, question: 'Why?' },
    { assessment_id: exportId },
    { endpoint: target, enable_mochi: true, question: 'Why?' },
    { endpoint: target, question: '  ' },
    { endpoint: target, question: 'x'.repeat(2001) },
    { endpoint: 'http://example.com/mcp', question: 'Why?' },
    { session_id: 'invalid', question: 'Why?' },
  ]) {
    const result = await callMochi(client, args);
    assert.equal(result.isError, true);
  }
  assert.equal(calls, 0);
});

for (const [name, response, expected] of [
  ['expired session', () => new Response('private upstream body', { status: 410 }), /expired/],
  ['rate limit', () => new Response('private upstream body', { status: 429 }), /Try again later/],
  ['timeout', () => { throw new DOMException('Timed out', 'TimeoutError'); }, /timed out/],
  ['mismatched session', () => Response.json({ session_id: exportId, reply: 'private upstream body' }), /could not reply/],
]) {
  test(`handles a Mochi ${name} without restarting the assessment`, async t => {
    const paths = [];
    const client = await connected(t, unexpectedScore, async url => {
      paths.push(url.pathname);
      return response();
    });
    const result = await callMochi(client, { session_id: mochiSession, question: 'Why?' });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, expected);
    assert.doesNotMatch(JSON.stringify(result), /private upstream body/);
    assert.deepEqual(paths, ['/api/trust-score/v1/chat']);
  });
}
