import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Agentopia, AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';
import { z } from 'zod';
import { analysisOutput, analyzeDimensions, formatDimensionAnalysis } from './dimension-analysis.js';
import { failureDetails, type Diagnostic } from './diagnostics.js';
import { MAX_MESSAGE_LENGTH, isOpaqueReference } from './public-contract/mochi-contract.js';
import { fetchTrustReport } from './public-contract/trust-score.js';
import { requestMochi } from './ask-mochi.js';
import { websiteTransport } from './website-transport.js';

type ScoreClient = Pick<Agentopia, 'assess'>;
const endpointInput = {
  endpoint: z.string().max(2048).url().refine(value => {
    if (!/^https:\/\//iu.test(value) || /[#\s]/u.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password && url.port !== '0';
  }, 'Use a public HTTPS MCP endpoint without credentials or a fragment.')
    .describe('The full public HTTPS MCP server endpoint, including its path.'),
};
const assessmentAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const sessionId = z.string().min(16).max(128).refine(isOpaqueReference, 'Use the session_id returned by ask_mochi.');

export function createServer(
  client: ScoreClient = new Agentopia({ maxConcurrency: 1, timeoutMs: 120_000 }), fetcher: typeof fetch = fetch,
  diagnostic?: Diagnostic,
) {
  const server = new McpServer({ name: 'agentopia-trust-score', version: '0.1.0' });
  server.registerTool('get_trust_score', {
    title: 'Get trust score',
    description: 'Use when the user asks for the overall Agentopia trust score only (0–100 or null). For dimension scores, reasons or improvement tips, use 3_dimensional_analysis by itself. This starts a new assessment of the public HTTPS endpoint.',
    inputSchema: endpointInput,
    outputSchema: { trust_score: z.number().min(0).max(100).nullable() },
    annotations: assessmentAnnotations,
  }, async ({ endpoint }, extra) => {
    const tool = 'get_trust_score';
    diagnostic?.('tool_started', { tool });
    try {
      const assessment = await client.assess(endpoint, { signal: extra.signal });
      const result = assessment.toJSON();
      diagnostic?.('tool_completed', { tool });
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      diagnostic?.('tool_failed', { tool, phase: 'assessment', ...failureDetails(error, extra.signal) });
      const message = error instanceof RateLimitError
        ? `Agentopia is busy. ${error.retryAfter === null ? 'Try again later.' : `Try again after ${error.retryAfter} seconds.`}`
        : error instanceof TypeError ? 'Use a public HTTPS MCP endpoint without credentials or a fragment.'
        : error instanceof AgentopiaError ? 'The trust score service is unavailable or the request timed out. The assessment was not retried.'
        : 'The trust score request could not be completed. The assessment was not retried.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  });
  server.registerTool('3_dimensional_analysis', {
    title: '3-dimensional analysis',
    description: 'Use by itself for an Agentopia breakdown of Connection, Capability and Security. Present all three as separate bullets in that order, with reasons and improvement tips under their dimension when available. Do not also call get_trust_score for the same breakdown, including on failure. This starts a new assessment of the public HTTPS endpoint and registers it for monthly history.',
    inputSchema: endpointInput,
    outputSchema: analysisOutput,
    annotations: assessmentAnnotations,
  }, async ({ endpoint }, extra) => {
    const tool = '3_dimensional_analysis';
    diagnostic?.('tool_started', { tool });
    try {
      const result = await analyzeDimensions(new URL(endpoint).href, extra.signal, fetcher, diagnostic);
      const text = formatDimensionAnalysis(result);
      diagnostic?.('tool_completed', { tool });
      return { content: [{ type: 'text', text }], structuredContent: result };
    } catch (error) {
      diagnostic?.('tool_failed', { tool, phase: 'assessment', ...failureDetails(error, extra.signal) });
      const message = error instanceof RateLimitError
        ? 'Agentopia is busy. Try again later.'
        : 'The dimension analysis could not be completed. The assessment was not retried.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  });
  server.registerTool('ask_mochi', {
    title: 'Ask Mochi',
    description: 'Ask Agentopia’s website assistant about a specific MCP server’s displayed trust score, evidence coverage, or practical improvements. Pass the user’s question. Start with endpoint and question to run one fresh assessment and register the endpoint for monthly history. For follow-up questions, pass the returned session_id and question to reuse the assessment and conversation. Supply exactly one of endpoint or session_id. Present Mochi’s reply to the user.',
    inputSchema: z.object({
      endpoint: endpointInput.endpoint.optional(),
      session_id: sessionId.optional().describe('The session_id from the previous ask_mochi reply. Use for follow-ups in the same conversation.'),
      question: z.string().max(MAX_MESSAGE_LENGTH).trim().min(1).describe('The user’s question for Mochi.'),
    }).strict(),
    outputSchema: { reply: z.string().min(1), session_id: sessionId },
    annotations: assessmentAnnotations,
  }, async ({ endpoint, session_id, question }, extra) => {
    if ((endpoint === undefined) === (session_id === undefined)) {
      return { isError: true, content: [{ type: 'text', text: 'Provide either endpoint for a new assessment or session_id for a follow-up.' }] };
    }

    const tool = 'ask_mochi';
    const transport = websiteTransport(fetcher);
    const deadline = (ms: number) => AbortSignal.any([extra.signal, AbortSignal.timeout(ms)]);
    let signal = extra.signal;
    let phase: 'assessment' | 'chat_session' | 'chat_reply' = 'assessment';
    diagnostic?.('tool_started', { tool });
    try {
      signal.throwIfAborted();
      let session = session_id;
      if (endpoint !== undefined) {
        signal = deadline(120_000);
        const target = new URL(endpoint).href;
        const report = await fetchTrustReport(target, signal, true, transport);
        signal.throwIfAborted();
        if (report.subject.endpoint !== target) throw new Error('Mismatched assessment endpoint.');
        phase = 'chat_session';
        signal = deadline(35_000);
        session = (await requestMochi({ export_id: report.export_id }, signal, transport)).session_id;
      } else {
        signal = deadline(35_000);
      }
      phase = 'chat_reply';
      const result = await requestMochi({ session_id: session!, message: question }, signal, transport);
      signal.throwIfAborted();
      if (result.session_id !== session) throw new Error('Mismatched conversation.');
      diagnostic?.('tool_completed', { tool });
      return { content: [{ type: 'text', text: result.reply }], structuredContent: result };
    } catch (error) {
      const failure = failureDetails(error, signal);
      diagnostic?.('tool_failed', { tool, phase, ...failure });
      const message = error instanceof RateLimitError
        ? 'Agentopia is busy or this conversation has reached its limit. Try again later or start a new conversation if the limit persists.'
        : error instanceof AgentopiaError && error.statusCode === 410 && phase !== 'assessment'
          ? 'This Mochi conversation has expired. Use endpoint to start a new assessment.'
          : failure.reason === 'timeout' ? 'The Mochi request timed out.'
          : phase === 'assessment' ? 'The assessment for Mochi could not be completed.'
          : 'Mochi could not reply. Try again.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  });
  return server;
}
