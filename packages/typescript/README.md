# Agentopia Trust SDK

Async TypeScript and JavaScript client for Agentopia's hosted MCP trust scores.
One assessment returns **Static** and **Static + Dynamic** scores. Requires
Node.js 22.12 or later and internet access. No API key or LLM credentials are needed.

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

Output captured from the packaged SDK on December 2, 2026 (Pacific time):

```json
{
  "endpoint": "https://api.ssearch.cc/mcp",
  "assessed_at": "2026-12-03T06:12:54.274Z",
  "static": 75.5,
  "static_plus_dynamic": 73.1
}
```

These are saved assessment results. Running the code again can return different
scores or unavailable values as endpoint behavior and backend evidence change.
The UTC timestamp identifies the assessment; it does not establish retained test
freshness.

The packaged example also accepts an endpoint:

```bash
node node_modules/agentopia-trust-sdk/examples/trust-scores.mjs https://api.ssearch.cc/mcp
```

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
