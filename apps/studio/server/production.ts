import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { TRUST_API } from '../src/trust-contract.ts';
import { LocalAPIError, sendJSON } from './local-api.ts';
import { createPortableExportHandler } from './portable-export.ts';
import { createTrustScoreHandler } from './trust-score-api.ts';

const edgeToken = process.env.AGENTOPIA_EDGE_TOKEN;
const trustToken = process.env.AGENTOPIA_TRUST_SERVICE_TOKEN;
const scorer = URL.parse(process.env.AGENTOPIA_TRUST_SERVICE_URL ?? '');
const port = Number(process.env.PORT);
if (!edgeToken?.trim() || !trustToken?.trim() || !scorer || scorer.protocol !== 'http:' ||
    !scorer.hostname.endsWith('.railway.internal') || scorer.pathname !== '/' || scorer.username ||
    scorer.password || scorer.search || scorer.hash || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Configure Studio’s private scorer URL, service token, edge token and port.');
}

const expected = Buffer.from(`Bearer ${edgeToken}`);
function authorize(req: IncomingMessage) {
  const actual = Buffer.from(req.headers.authorization ?? '');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new LocalAPIError(403, 'Forbidden.');
}

// Only assessments need to wake a sleeping scorer. Wait for readiness before
// sending a POST so a cold start cannot accidentally submit the same job twice.
const fetchTrust: typeof fetch = async (input, init) => {
  if ([TRUST_API.assessment, TRUST_API.scores].some(path => path === new URL(input as URL).pathname)) {
    const signal = AbortSignal.any([AbortSignal.timeout(14_000), ...(init?.signal ? [init.signal] : [])]);
    while (true) {
      signal.throwIfAborted();
      const ready = await fetch(new URL('/healthz', scorer), { signal, redirect: 'error' })
        .then(async response => { await response.body?.cancel(); return response.ok; }, () => false);
      if (ready) break;
      await delay(350, undefined, { signal });
    }
  }
  return fetch(input, init);
};

const dist = resolve('dist');
const contentTypes: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css',
  svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2' };
const assets = new Map<string, { path: string; format: string }>();
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  const format = contentTypes[entry.name.split('.').at(-1) ?? ''];
  if (!entry.isFile() || !format) continue;
  const path = resolve(entry.parentPath, entry.name);
  assets.set(`/${relative(dist, path)}`, { path, format });
}
const index = assets.get('/index.html');
if (!index) throw new Error('Build Studio before starting the server.');

// Chromium can load the trusted build here, isolated from both API listeners.
const capture = createServer((req, res) => {
  const path = req.url?.split('?')[0];
  const asset = req.method === 'GET' && (path === '/' ? index : assets.get(path ?? ''));
  if (!asset) { res.writeHead(404).end(); return; }
  const file = createReadStream(asset.path);
  file.once('error', () => res.destroy());
  res.once('close', () => file.destroy());
  res.writeHead(200, { 'Content-Type': asset.format, 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:" });
  file.pipe(res);
});
capture.listen(0, '127.0.0.1');
await once(capture, 'listening');
const address = capture.address();
if (!address || typeof address === 'string') throw new Error('Capture server failed to start.');
const captureOrigin = `http://127.0.0.1:${address.port}`;
const trust = createTrustScoreHandler({ url: scorer.href, token: trustToken }, fetchTrust, authorize);
const portable = createPortableExportHandler(authorize, 2);
const server = createServer({ requestTimeout: 15_000 }, (req, res) => {
  const path = req.url?.split('?')[0];
  if (req.method === 'GET' && path === '/healthz') { sendJSON(res, 200, { status: 'ok' }); return; }
  if (Object.values(TRUST_API).some(route => route === path)) { void trust.handle(req, res); return; }
  if (path === '/api/portable' || path?.startsWith('/api/portable/')) {
    void portable.handle(req, res, captureOrigin);
    return;
  }
  sendJSON(res, 404, { error: 'Not found.' });
});
server.listen(port, '::', () => console.log('Agentopia Studio API is listening.'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    trust.close(); portable.close();
    server.close(); server.closeAllConnections();
    capture.close(); capture.closeAllConnections();
  });
}
