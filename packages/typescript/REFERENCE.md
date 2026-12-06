# Agentopia SDK reference

## Scores and evidence

`assessment.toJSON()` always returns `{ trust_score: score }`. The backend selects
combined when any dimension has `partial` or `available` dynamic evidence, otherwise
Static. `assessment.mode` identifies the selected basis. A measured zero is
valid and does not trigger fallback. Unavailable scores remain `null`.

Use `assessment.mode`, `assessment.score` and `assessment.dimensions` for the
selected result. Full validated data is in `assessment.scores`. Dimension keys
are `connection`, `interaction` (Capability) and `security`; each has `score` and
`dynamic_status`. An overall score requires at least two scored dimensions.

Version 0.2.0 uses the single-score response schema `3.0` from
`POST /api/trust-score/v1/scores`. This replaces the paired `modes` response and
removes `assessment.static` and `assessment.combined`. The scoring calculation
remains V2.3. Deploy the matching backend before using this SDK version.
The SDK does not calculate scores locally or generate Reasons or Improvement tips.

Each assessment collects bounded static evidence and current Connection
observations. Dynamic Capability and Security use matching retained backend
results; the request does not run new tool-execution tests or dynamic LLM judges.
Static + Dynamic may therefore include fresh Connection measurements while other
dimensions remain static-only. Use each dimension's `dynamic_status` to inspect
availability. The current API's `dynamic_evidence_source: "retained"` field does
not describe fresh Connection measurements. `assessed_at` dates the assessment,
not retained test freshness. Results are snapshots, rather than monitoring.

## Timeouts, cancellation and errors

```js
import { Agentopia, RateLimitError } from 'agentopia-trust-sdk';

const client = new Agentopia({ timeoutMs: 150_000, maxConcurrency: 2 });
const controller = new AbortController();
// Call controller.abort() to cancel a queued or active request.

try {
  const assessment = await client.assess('https://api.ssearch.cc/mcp', {
    signal: controller.signal,
  });
  console.log(assessment.toJSON());
} catch (error) {
  if (error instanceof RateLimitError) {
    console.error('Rate limited. Retry after seconds:', error.retryAfter);
  } else {
    throw error;
  }
}
```

`timeoutMs` defaults to 150,000 milliseconds and starts after a concurrency slot
is acquired; it covers the request and response body. Cancellation rejects with
an `AbortError`. `AgentopiaError` exposes `statusCode` when an HTTP failure is
available; `RateLimitError` uses status 429 and exposes `retryAfter` in seconds,
or `null` when the header is absent or invalid. Error messages omit upstream
bodies and transport messages. Responses are validated and limited to 512 KiB.

Assessment POSTs are never automatically retried, because collection may already
have started when a timeout occurs. Redirects are rejected. Hosted assessments
accept public HTTPS MCP endpoints without embedded credentials or URL fragments;
they use anonymous discovery. No SDK credentials are sent.

For a compatible self-hosted service, set `baseUrl`. HTTPS is required except
for local development on `localhost`, `127.0.0.1` or `[::1]`. An optional `fetch`
implementation can be supplied for custom transports or tests.

