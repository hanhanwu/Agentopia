const trust = '/api/trust-score/v1';
const trustRoutes = new Set([trust, `${trust}/chat`, `${trust}/explanations`, `${trust}/pdf`, `${trust}/scores`]);

function json(status, body) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...(status === 429 ? { 'Retry-After': '2' } : {}) } });
}

async function wakeStudio(origin, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  while (!deadline.aborted) {
    const ready = await fetch(new URL('/healthz', origin).href, { signal: deadline, redirect: 'manual' })
      .then(async response => { await response.body?.cancel(); return response.ok; }, () => false);
    if (ready) return true;
    if (!deadline.aborted) await new Promise(resolve => setTimeout(resolve, 400));
  }
  return false;
}

// A small Agentopia-owned endpoint for trying the assessment form.
async function demo(request) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (!request.headers.get('content-type')?.startsWith('application/json') || !request.body) {
    return json(415, { error: 'Expected JSON.' });
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 8192) { await reader.cancel(); return json(413, { error: 'Request is too large.' }); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }

  let body;
  try { body = JSON.parse(text); }
  catch { return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (body?.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return json(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
  }
  if (body.id === undefined) return new Response(null, { status: 202 });
  const results = {
    initialize: { protocolVersion: '2025-11-25', capabilities: { tools: {} },
      serverInfo: { name: 'Agentopia demo endpoint', version: '1.0.0' } },
    ping: {},
    'tools/list': { tools: [] },
  };
  const response = { jsonrpc: '2.0', id: body.id };
  if (!Object.hasOwn(results, body.method)) {
    return json(200, { ...response, error: { code: -32601, message: 'Method not found' } });
  }
  return json(200, { ...response, result: results[body.method] });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/demo-mcp') return demo(request);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const portable = /^\/api\/portable(?:\/[0-9a-f-]{36}(?:\/gif)?)?$/u.test(url.pathname);
    if (!portable && !trustRoutes.has(url.pathname)) return json(404, { error: 'Not found.' });
    const origin = request.headers.get('origin');
    if ((origin && origin !== url.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
      return json(403, { error: 'Same-origin requests only.' });
    }
    if (request.method === 'POST' && (url.pathname === trust || url.pathname === `${trust}/scores` || url.pathname === `${trust}/chat` || url.pathname === '/api/portable')) {
      const limiter = portable ? env.STUDIO_EXPORTS : env.STUDIO_WRITES;
      const { success } = await limiter.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
      if (!success) return json(429, { error: 'Too many requests. Try again shortly.' });
    }
    if (!env.AGENTOPIA_EDGE_TOKEN || !env.AGENTOPIA_STUDIO_ORIGIN) return json(503, { error: 'Studio API is unavailable.' });
    const headers = new Headers({ Authorization: `Bearer ${env.AGENTOPIA_EDGE_TOKEN}` });
    const contentType = request.headers.get('content-type');
    if (contentType) headers.set('Content-Type', contentType);
    try {
      let target;
      try {
        target = new URL(env.AGENTOPIA_STUDIO_ORIGIN);
        if (target.protocol !== 'https:' || target.username || target.password || target.pathname !== '/' || target.search || target.hash) throw new Error();
      } catch { return json(503, { error: 'Studio API is unavailable.' }); }
      target.pathname = url.pathname;
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(125_000)]);
      // Wake the API before new work so a cold start cannot replay an export or assessment.
      if (request.method === 'POST' && (url.pathname === trust || url.pathname === `${trust}/scores` || url.pathname === '/api/portable') && !await wakeStudio(target, signal)) {
        return json(503, { error: 'Studio is starting. Try again shortly.' });
      }
      const upstream = await fetch(target.href, { method: request.method, body: request.body, headers, signal, redirect: 'manual' });
      if (upstream.status >= 300 && upstream.status < 400) {
        await upstream.body?.cancel();
        return json(502, { error: 'Studio API returned an unexpected redirect.' });
      }
      const responseHeaders = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      for (const name of ['Content-Type', 'Content-Disposition', 'X-Agentopia-PDF-Format', 'Retry-After']) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    } catch (error) {
      console.warn('Studio proxy request failed:', error instanceof Error ? error.message : 'Unknown upstream error.');
      return json(502, { error: 'Studio API is unavailable. Try again.' });
    }
  },
};
