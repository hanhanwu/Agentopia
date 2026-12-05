# Agentopia Trust SDK

Async TypeScript and JavaScript client for Agentopia's hosted MCP trust scores.
One assessment returns **Static + Dynamic** when dynamic evidence is available,
otherwise **Static**. Requires Node.js 22.12 or later and internet access. No API key or LLM credentials are needed.

## Install

```bash
npm install agentopia-trust-sdk
```

The package includes compiled JavaScript and TypeScript declarations and uses ESM
imports. Use an `.mjs` file, or set `"type": "module"` in your project's
`package.json`. No repository checkout or local scoring backend is needed.
Browser use is not currently supported.

## Get scores

Save this as `trust-scores.mjs`, replace the endpoint if needed, and run
`node trust-scores.mjs`. The same imports and methods work in TypeScript.

```js
import { Agentopia } from 'agentopia-trust-sdk';

const endpoint = 'https://api.ssearch.cc/mcp'; // Replace with your MCP endpoint.
const client = new Agentopia();
const assessment = await client.assess(endpoint);

console.log(JSON.stringify({
  endpoint: assessment.scores.subject.endpoint,
  assessed_at: assessment.scores.assessed_at,
  ...assessment.toJSON(),
}, null, 2));
```

Example output (illustrative):

```json
{
  "endpoint": "https://api.ssearch.cc/mcp",
  "assessed_at": "2026-12-03T06:12:54.274Z",
  "static_plus_dynamic": 73.1
}
```

The backend selects one score. Partial dynamic evidence is sufficient; zero is a
valid score. `assessment.mode` is `combined` or `static`, `assessment.score` is the
selected value, and `assessment.dimensions` contains its dimension scores.
Static fallback serializes as `{ "static": 75.5 }`. Unavailable values stay `null`.

## Multiple endpoints

Reuse a client to bound concurrent requests (two by default). `Promise.allSettled`
preserves successful results when another endpoint fails.

```js
import { Agentopia } from 'agentopia-trust-sdk';

// Replace with your list of MCP endpoints.
const endpoints = ['https://api.ssearch.cc/mcp', 'https://mcp.exa.ai/mcp'];
// Adjust maxConcurrency (suggested: 2).
const client = new Agentopia({ maxConcurrency: 2 });
const results = await Promise.allSettled(endpoints.map(url => client.assess(url)));

for (const [index, result] of results.entries()) {
  console.log({
    endpoint: endpoints[index],
    result: result.status === 'fulfilled' ? result.value.toJSON() : result.reason.message,
  });
}
```

Unavailable scores remain `null`. Static + Dynamic uses current Connection
observations and matching retained Capability/Security evidence; it does not run
new tool-execution tests. Assessment requests are never automatically retried.

For dimension scores, timeouts, cancellation and error handling, see the
[SDK reference](https://github.com/hanhanwu/Agentopia/blob/main/packages/typescript/REFERENCE.md).
