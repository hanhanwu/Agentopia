import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Agentopia, AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';
import { z } from 'zod';
import { analysisOutput, analyzeDimensions, formatDimensionAnalysis } from './dimension-analysis.js';
import { failureDetails, type Diagnostic } from './diagnostics.js';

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

export function createServer(
  client: ScoreClient = new Agentopia({ maxConcurrency: 1, timeoutMs: 120_000 }), fetcher: typeof fetch = fetch,
  diagnostic?: Diagnostic,
) {
  const server = new McpServer({ name: 'agentopia-trust-score', version: '0.1.0' });
  server.registerTool('get_trust_score', {
    title: 'Get trust score',
    description: [
      'Use for the overall Agentopia trust score only (0–100 or null).',
      'If the user has not supplied a clear target, ask for their full public HTTPS MCP endpoint and wait for their reply before calling this tool.',
      'Never guess the endpoint or substitute a default or demo URL. Use an explicitly supplied valid endpoint without asking again.',
      'If trust_score is null, say the score is unavailable. Do not speculate about the cause or suggest another analysis.',
      'For dimension scores, reasons or improvement tips, use 3_dimensional_analysis by itself. This starts a new assessment of the public HTTPS endpoint.',
    ].join(' '),
    inputSchema: {
      endpoint: endpointInput.endpoint.describe('The full public HTTPS MCP endpoint supplied by the user, including its path. Ask the user if missing.'),
    },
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
  return server;
}
