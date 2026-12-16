import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Agentopia, AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';
import { z } from 'zod';
import { answerWithMochi } from './ask-mochi.js';
import { analysisOutput, analyzeDimensions, formatDimensionAnalysis } from './dimension-analysis.js';
import { failureDetails, type Diagnostic, type Tool } from './diagnostics.js';
import { MAX_MESSAGE_LENGTH, isOpaqueReference } from './public-contract/mochi-contract.js';
import { TRUST_API } from './public-contract/trust-contract.js';
import { parseTrustScores } from './public-contract/trust-score-response.js';
import { websiteTransport } from './website-transport.js';

type ScoreClient = Pick<Agentopia, 'assess'>;
const endpoint = z.string().max(2048).url().refine(value => {
  if (!/^https:\/\//iu.test(value) || /[#\s]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && url.port !== '0';
}, 'Use a public HTTPS MCP endpoint without credentials or a fragment.');
const reference = z.string().min(16).max(128).refine(isOpaqueReference, 'Use the reference returned by the tool.');
const inputSchema = z.object({
  endpoint: endpoint.optional().describe('The full public HTTPS MCP endpoint. Ask the user for it before starting a new assessment if they have not supplied it.'),
  enable_mochi: z.boolean().optional().describe('Opt in only if asked to save a reference for future Mochi follow-ups. A standard assessment uses only endpoint.'),
  question: z.string().max(MAX_MESSAGE_LENGTH).trim().min(1).optional().describe('A follow-up the user asked after receiving an assessment. Provide one of assessment_id, session_id, or the original endpoint.'),
  assessment_id: reference.optional().describe('Use the assessment_id returned by this tool for the first Mochi question.'),
  session_id: reference.optional().describe('Use the session_id returned by Mochi for subsequent questions.'),
}).strict();
const mochiOutput = {
  assessment_id: reference.optional().describe('Reference to the saved assessment when enable_mochi was true.'),
  reply: z.string().min(1).optional().describe('Mochi’s answer when a question was provided.'),
  session_id: reference.optional().describe('Conversation reference for the next Mochi question.'),
};
const assessmentAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const endpointPrompt = 'What is the public HTTPS endpoint of the MCP server you want to assess?';
const assessmentInstructions = `Before a new assessment, if the user has not supplied the endpoint, ask: “${endpointPrompt}” Wait for their answer before calling this tool. For a standard assessment, call with only endpoint, show the result, and wait for the user.`;
const mochiInstructions = 'Use Mochi only after the user asks a follow-up about the result. Then call this same tool with question and the saved assessment_id or session_id. If neither reference is available, pass the endpoint from the original assessment and question. Show only Mochi’s reply to the follow-up.';

type Assessment = (endpoint: string, enableMochi: boolean, signal: AbortSignal) => Promise<CallToolResult>;

async function scoreWithReference(endpoint: string, signal: AbortSignal, fetcher: typeof fetch) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const response = await websiteTransport(fetcher)(TRUST_API.scores, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: deadline,
    body: JSON.stringify({ type: 'mcp', identifier: endpoint, retain_for_mochi: true }),
  });
  const payload = await response.json();
  deadline.throwIfAborted();
  const score = parseTrustScores(payload);
  if (score.subject.endpoint !== endpoint || !isOpaqueReference(payload.export_id)) {
    throw new Error('Missing or mismatched score assessment.');
  }
  return { trust_score: score.score, assessment_id: payload.export_id };
}

export function createServer(
  client: ScoreClient = new Agentopia({ maxConcurrency: 1, timeoutMs: 120_000 }), fetcher: typeof fetch = fetch,
  diagnostic?: Diagnostic,
) {
  const server = new McpServer({ name: 'agentopia-trust-score', version: '0.1.0' });

  const route = (tool: Tool, assess: Assessment) => async (args: z.infer<typeof inputSchema>, { signal }: { signal: AbortSignal }): Promise<CallToolResult> => {
    const { endpoint, enable_mochi, question, assessment_id, session_id } = args;
    if (endpoint === undefined && assessment_id === undefined && session_id === undefined) {
      return { isError: true, content: [{ type: 'text', text: endpointPrompt }] };
    }
    if (question !== undefined) {
      const references = [endpoint, assessment_id, session_id].filter(value => value !== undefined);
      if (references.length !== 1 || enable_mochi !== undefined) {
        return { isError: true, content: [{ type: 'text', text: 'For a Mochi question, provide exactly one of assessment_id, session_id, or endpoint. Use enable_mochi only for an assessment.' }] };
      }
      return answerWithMochi({ endpoint: endpoint && new URL(endpoint).href, assessment_id, session_id, question }, signal, fetcher, tool, diagnostic);
    }
    if (!endpoint || assessment_id !== undefined || session_id !== undefined) {
      return { isError: true, content: [{ type: 'text', text: 'Provide an endpoint for an assessment or a question with a Mochi reference.' }] };
    }
    return assess(endpoint, enable_mochi === true, signal);
  };

  server.registerTool('get_trust_score', {
    title: 'Get trust score',
    description: `Use when the user asks for the overall Agentopia trust score only (0–100 or null). For an initial request for dimension scores, reasons, or improvement tips, use 3_dimensional_analysis by itself. ${assessmentInstructions} ${mochiInstructions}`,
    inputSchema,
    outputSchema: { trust_score: z.number().min(0).max(100).nullable().optional(), ...mochiOutput },
    annotations: assessmentAnnotations,
  }, route('get_trust_score', async (endpoint, enableMochi, signal) => {
    const tool = 'get_trust_score';
    diagnostic?.('tool_started', { tool });
    try {
      const result = enableMochi
        ? await scoreWithReference(new URL(endpoint).href, signal, fetcher)
        : (await client.assess(endpoint, { signal })).toJSON();
      diagnostic?.('tool_completed', { tool });
      const text = JSON.stringify({ trust_score: result.trust_score });
      return { content: [{ type: 'text', text }], structuredContent: result };
    } catch (error) {
      diagnostic?.('tool_failed', { tool, phase: 'assessment', ...failureDetails(error, signal) });
      const message = error instanceof RateLimitError
        ? `Agentopia is busy. ${error.retryAfter === null ? 'Try again later.' : `Try again after ${error.retryAfter} seconds.`}`
        : error instanceof TypeError ? 'Use a public HTTPS MCP endpoint without credentials or a fragment.'
        : error instanceof AgentopiaError ? 'The trust score service is unavailable or the request timed out. The assessment was not retried.'
        : 'The trust score request could not be completed. The assessment was not retried.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  }));
  server.registerTool('3_dimensional_analysis', {
    title: '3-dimensional analysis',
    description: `Use by itself for an Agentopia breakdown of Connection, Capability and Security. Present all three as separate bullets in that order, with reasons and improvement tips under their dimension when available. Do not also call get_trust_score for the same breakdown, including on failure. ${assessmentInstructions} ${mochiInstructions}`,
    inputSchema,
    outputSchema: { dimensions: analysisOutput.dimensions.optional(), ...mochiOutput },
    annotations: assessmentAnnotations,
  }, route('3_dimensional_analysis', async (endpoint, enableMochi, signal) => {
    const tool = '3_dimensional_analysis';
    diagnostic?.('tool_started', { tool });
    try {
      const { assessmentId, dimensions } = await analyzeDimensions(new URL(endpoint).href, signal, fetcher, diagnostic);
      const structuredContent = enableMochi ? { dimensions, assessment_id: assessmentId } : { dimensions };
      diagnostic?.('tool_completed', { tool });
      return { content: [{ type: 'text', text: formatDimensionAnalysis(structuredContent) }], structuredContent };
    } catch (error) {
      diagnostic?.('tool_failed', { tool, phase: 'assessment', ...failureDetails(error, signal) });
      const message = error instanceof RateLimitError
        ? 'Agentopia is busy. Try again later.'
        : 'The dimension analysis could not be completed. The assessment was not retried.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  }));
  return server;
}
