import { Agentopia } from 'agentopia-trust-sdk';

const endpoint = process.argv[2] ?? 'https://api.ssearch.cc/mcp';
const client = new Agentopia();
const assessment = await client.assess(endpoint);

console.log(JSON.stringify({
  endpoint: assessment.scores.subject.endpoint,
  assessed_at: assessment.scores.assessed_at,
  ...assessment.toJSON(),
}, null, 2));
