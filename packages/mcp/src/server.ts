import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Agentopia, AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';
import { z } from 'zod';
import { analysisOutput, analyzeDimensions } from './dimension-analysis.js';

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

export function createServer(client: ScoreClient = new Agentopia({ maxConcurrency: 1, timeoutMs: 120_000 }), fetcher: typeof fetch = fetch) {
  const server = new McpServer({ name: 'agentopia-trust-score', version: '0.1.0' });
  server.registerTool('get_trust_score', {
    title: 'Get trust score',
    description: 'Submit your public endpoint URL, such as `https://agentopia.hanhanwu.com/demo-mcp`, and get the trust score between 0 - 100.',
    inputSchema: endpointInput,
    outputSchema: { trust_score: z.number().min(0).max(100).nullable() },
    annotations: assessmentAnnotations,
  }, async ({ endpoint }, extra) => {
    try {
      const assessment = await client.assess(endpoint, { signal: extra.signal });
      const result = assessment.toJSON();
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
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
    description: 'Assess a public HTTPS MCP endpoint and get Agentopia’s Connection, Capability and Security scores, reasons and improvement tips. This starts a new assessment and registers the endpoint for monthly history.',
    inputSchema: endpointInput,
    outputSchema: analysisOutput,
    annotations: assessmentAnnotations,
  }, async ({ endpoint }, extra) => {
    try {
      const result = await analyzeDimensions(new URL(endpoint).href, extra.signal, fetcher);
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      const message = error instanceof RateLimitError
        ? 'Agentopia is busy. Try again later.'
        : 'The dimension analysis could not be completed. The assessment was not retried.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  });
  return server;
}
