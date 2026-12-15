import { randomUUID } from 'node:crypto';
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Agentopia } from 'agentopia-trust-sdk';
import { createServer } from './server.js';
import type { Diagnostic } from './diagnostics.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8kb' }));
// Shared across protocol sessions so simultaneous clients cannot multiply concurrency.
const client = new Agentopia({ maxConcurrency: 1, timeoutMs: 120_000 });
let active = false;

app.get('/healthz', (_request, response) => { response.json({ status: 'ok' }); });
app.post('/mcp', async (request, response) => {
  const requestId = randomUUID();
  const started = performance.now();
  const diagnostic: Diagnostic = (event, details) => console.info(JSON.stringify({
    component: 'agentopia-mcp', request_id: requestId, event, elapsed_ms: Math.round(performance.now() - started), ...details,
  }));
  response.set('X-Request-Id', requestId);
  // Browser-origin access is explicit; ordinary remote MCP clients omit Origin.
  const origin = request.get('origin');
  const allowedOrigins = (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);
  if (origin && !allowedOrigins.includes(origin)) {
    response.status(403).json({ error: 'Origin is not allowed.' });
    return;
  }
  if (active) {
    diagnostic('adapter_busy', { status: 429 });
    response.set('Retry-After', '2').status(429).json({ error: 'Server is busy. Try again shortly.' });
    return;
  }
  active = true;
  response.on('finish', () => {
    if (response.statusCode >= 500) diagnostic('protocol_error', { status: response.statusCode });
  });
  response.on('close', () => {
    if (!response.writableFinished) diagnostic('client_disconnected');
  });
  try {
    const server = createServer(client, fetch, diagnostic);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.on('close', () => {
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
  } catch {
    if (!response.headersSent) response.status(500).json({ error: 'MCP request failed.' });
  } finally {
    active = false;
  }
});
app.all('/mcp', (_request, response) => { response.set('Allow', 'POST').status(405).end(); });
app.use((_error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  response.status(400).json({ error: 'Invalid JSON request or request too large.' });
});

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
const listener = app.listen(port, '0.0.0.0', () => { console.error(`Agentopia MCP listening on port ${port}`); });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { listener.close(); setTimeout(() => process.exit(0), 5000).unref(); });
}
