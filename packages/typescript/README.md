# Agentopia Trust SDK

Async TypeScript and JavaScript client for MCP server trust scores. Requires
Node.js 22.12+ and internet access. No API key is needed.

## Install

```bash
npm install agentopia-trust-sdk
```

Use ESM imports in an `.mjs` file, or set `"type": "module"` in `package.json`.
The package includes TypeScript declarations. Browser use is not supported.

## Get a trust score

```js
import { Agentopia } from 'agentopia-trust-sdk';

const client = new Agentopia();
const assessment = await client.assess('https://api.ssearch.cc/mcp');

console.log(JSON.stringify(assessment.toJSON(), null, 2));
```

Example output:

```json
{
  "trust_score": 73.1
}
```

`assessment.score` contains the numeric trust score. `assessment.dimensions`
contains dimension scores, and `assessment.scores` includes the endpoint and
assessment timestamp. Unavailable scores are `null`; zero is a valid score.

## Multiple endpoints

Reuse one client to limit concurrency. `Promise.allSettled` preserves successful
results when another endpoint fails.

```js
import { Agentopia } from 'agentopia-trust-sdk';

const endpoints = ['https://api.ssearch.cc/mcp', 'https://mcp.exa.ai/mcp'];
const client = new Agentopia({ maxConcurrency: 2 });
const results = await Promise.allSettled(endpoints.map(url => client.assess(url)));

for (const [index, result] of results.entries()) {
  console.log({
    endpoint: endpoints[index],
    result: result.status === 'fulfilled' ? result.value.toJSON() : result.reason.message,
  });
}
```

Assessment requests are never automatically retried. For timeouts, cancellation,
rate limits and dimension fields, see the
[SDK reference](https://github.com/hanhanwu/Agentopia/blob/main/packages/typescript/REFERENCE.md).
