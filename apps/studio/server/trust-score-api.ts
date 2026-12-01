import { parseTrustScores } from '../src/trust-scores.ts';
import { isOpaqueReference, parseChatRequest, parseChatResponse } from '../src/mochi-contract.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import { parseTrustResponse } from '../src/trust-score.ts';
import { resolveTrustInput } from '../src/trust-input.ts';
import { LocalAPIError, readJSON, requireLocalRequest, sendJSON } from './local-api.ts';

import { TRUST_API, TRUST_RESPONSE_SCHEMA } from '../src/trust-contract.ts';
export type TrustServiceConfig = { url: string; token?: string };

export function createTrustScoreHandler(config: TrustServiceConfig, fetcher: typeof fetch = fetch,
  authorize = requireLocalRequest) {
  const jobs = new Set<AbortController>();
  return {
    close() { for (const job of jobs) job.abort(); },
    async handle(req: IncomingMessage, res: ServerResponse) {
      let controller: AbortController | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => controller?.abort();
      try {
        authorize(req);
        if (req.method !== 'POST') throw new LocalAPIError(405, 'Use POST.');
        const body = await readJSON(req, 8192);
        if (!body || typeof body !== 'object') throw new LocalAPIError(400, 'Invalid request.');
        const input = body as Record<string, unknown>;
        const path = req.url?.split('?')[0];
        if (!Object.values(TRUST_API).some(route => route === path)) throw new LocalAPIError(404, 'Unknown assessment route.');
        const pdf = path === TRUST_API.pdf;
        const chat = path === TRUST_API.chat;
        const explanations = path === TRUST_API.explanations;
        let request: Record<string, string | boolean>;
        if (chat) {
          try { request = parseChatRequest(input); }
          catch { throw new LocalAPIError(400, 'Invalid message.'); }
        } else if (pdf || explanations) {
          if (!isOpaqueReference(input.export_id)) throw new LocalAPIError(400, 'Invalid report reference.');
          request = { export_id: input.export_id };
        } else {
          if (input.type !== 'mcp' && input.type !== 'agent') throw new LocalAPIError(400, 'Choose Agent or MCP Server.');
          const result = resolveTrustInput(input.type, typeof input.identifier === 'string' ? input.identifier : '');
          if (result.status !== 'ready') throw new LocalAPIError(result.status === 'unavailable' ? 422 : 400, result.message);
          request = { type: 'mcp', identifier: result.endpoint };
          if(path !== TRUST_API.scores && input.defer_explanations===true)request.defer_explanations=true;
        }
        if (!config.url) throw new LocalAPIError(503, 'The assessment service is not configured.');
        const target = new URL(config.url);
        if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || target.search || target.hash) throw new LocalAPIError(503, 'The assessment service is not configured.');
        target.pathname = `${target.pathname.replace(/\/$/u, '')}${path}`;
        if (jobs.size >= 2) throw new LocalAPIError(429, 'Two requests are running. Try again shortly.');
        controller = new AbortController(); jobs.add(controller); res.once('close', cancel);
        deadline = setTimeout(cancel, pdf ? 80000 : chat ? 35000 : explanations ? 15000 : 125000);
        const upstream = await fetcher(target, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) },
          body: JSON.stringify(request) });
        if (!upstream.ok) {
          await upstream.body?.cancel();
          throw new LocalAPIError([400,403,404,410,422,429,503,504].includes(upstream.status) ? upstream.status : 502,
            pdf ? 'The PDF could not be exported. Reassess and try again.' : chat ? 'Mochi could not reply. Try again.' :
              upstream.status === 403 ? 'This MCP endpoint is unavailable for hosted assessment.' : 'The assessment could not be completed. Try again.');
        }
        // Bound responses and never pass through upstream headers or diagnostic messages.
        const chunks: Uint8Array[] = []; let size = 0;
        if (!upstream.body) throw new Error('Empty response');
        const reader = upstream.body.getReader();
        try {
          while (true) {
            const {done, value} = await reader.read();
            if (done) break;
            size += value.length;
            if (size > (pdf ? 10 * 1024 * 1024 : 512 * 1024)) { controller.abort(); throw new Error('Oversized response'); }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
        const bytes = Buffer.concat(chunks);
        if (res.destroyed) return;
        if (pdf) {
          if (!upstream.headers.get('content-type')?.startsWith('application/pdf') || bytes.subarray(0,5).toString() !== '%PDF-') throw new Error('Invalid PDF');
          res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
            ...(upstream.headers.get('X-Agentopia-PDF-Format') === 'dimensions-v23' ? { 'X-Agentopia-PDF-Format': 'dimensions-v23' } : {}),
            'Content-Disposition': 'attachment; filename="agentopia-mcp-trust-score.pdf"' });
          res.end(bytes);
        } else if (path === TRUST_API.scores) {
          const scores = parseTrustScores(JSON.parse(bytes.toString('utf8')));
          if (scores.subject.endpoint !== request.identifier) throw new Error('Mismatched endpoint');
          sendJSON(res, 200, scores);
        } else if (chat) {
          sendJSON(res, 200, parseChatResponse(JSON.parse(bytes.toString('utf8'))));
        } else {
          const report = parseTrustResponse(JSON.parse(bytes.toString('utf8')));
          sendJSON(res, 200, { schema_version: TRUST_RESPONSE_SCHEMA, report });
        }
      } catch (error) {
        const failure = error instanceof LocalAPIError ? error : new LocalAPIError(502, 'The assessment service is unavailable. Try again.');
        sendJSON(res, failure.status, { error: failure.message });
      } finally {
        if (deadline) clearTimeout(deadline);
        if (controller) { controller.abort(); jobs.delete(controller); }
        res.removeListener('close', cancel);
      }
    },
  };
}

export function trustScorePlugin(): Plugin {
  const install = (server: ViteDevServer | PreviewServer) => {
    const env = loadEnv(server.config.mode, server.config.envDir, '');
    const handler = createTrustScoreHandler({ url: env.AGENTOPIA_TRUST_SERVICE_URL ?? '', token: env.AGENTOPIA_TRUST_SERVICE_TOKEN });
    server.httpServer?.once('close', () => handler.close());
    server.middlewares.use((req, res, next) => {
      const path = req.url?.split('?')[0];
      if (Object.values(TRUST_API).some(route=>route===path)) void handler.handle(req, res);
      else next();
    });
  };
  return { name: 'agentopia-assessment-api', configureServer: install, configurePreviewServer: install };
}
