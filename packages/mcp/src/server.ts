import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Agentopia, AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';
import { z } from 'zod';

type ScoreClient = Pick<Agentopia, 'assess'>;

export function createServer(client: ScoreClient = new Agentopia({ maxConcurrency: 1, timeoutMs: 120_000 })) {
  const server = new McpServer({ name: 'agentopia-trust-score', version: '0.1.0' });
  server.registerTool('get_trust_score', {
    title: 'Get trust score',
    description: 'Assess a public HTTPS MCP endpoint and return its Agentopia trust score (0–100), or null when unavailable. Collects bounded protocol/discovery observations and reuses available retained evidence; does not execute target tools or run new LLM judgments. Submissions register the endpoint for monthly history. A score is not a safety guarantee.',
    inputSchema: {
      endpoint: z.string().max(2048).url().refine(value => {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !/\s/u.test(value);
      }, 'Use a public HTTPS MCP endpoint without credentials or a fragment.')
        .describe('The full public HTTPS MCP server endpoint, including its path.'),
    },
    outputSchema: { trust_score: z.number().min(0).max(100).nullable() },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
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
  return server;
}
