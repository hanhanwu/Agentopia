// Run from any directory: node package-smoke.mjs /absolute/path/to/package.tgz
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const tarball = resolve(process.argv[2]);
const directory = mkdtempSync(join(tmpdir(), 'agentopia-sdk-smoke-'));
writeFileSync(join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', join(directory, 'cache'), tarball], { cwd: directory, stdio: 'inherit' });
const pkg = JSON.parse(readFileSync(join(directory, 'node_modules/agentopia-trust-sdk/package.json'), 'utf8'));
assert.equal(pkg.name, 'agentopia-trust-sdk');
assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
const source = `import { Agentopia, AgentopiaError, RateLimitError, type TrustScores } from 'agentopia-trust-sdk';
const fixture: TrustScores = {
  schema_version: '2.0', scoring_version: '2.3', subject: { endpoint: 'https://example.com/mcp' },
  assessed_at: '2026-12-02T12:00:00Z', dynamic_evidence_source: 'retained',
  modes: {
    static: { score: 70, dimensions: { connection: { score: 70, dynamic_status: 'not_selected' }, interaction: { score: 70, dynamic_status: 'not_selected' }, security: { score: null, dynamic_status: 'not_selected' } } },
    combined: { score: 80, dimensions: { connection: { score: 80, dynamic_status: 'available' }, interaction: { score: 80, dynamic_status: 'static_only' }, security: { score: null, dynamic_status: 'unavailable' } } },
  },
};
const client = new Agentopia({ fetch: async () => Response.json(fixture) });
const result = await client.assess('https://example.com/mcp');
const score: number | null = result.static.score;
if (score !== 70 || result.combined.score !== 80 || result.combined.dimensions.security.score !== null) throw new Error('Invalid artifact result');
if (!(new RateLimitError(3) instanceof AgentopiaError)) throw new Error('Invalid error exports');
console.log(JSON.stringify(result));
`;
writeFileSync(join(directory, 'smoke.ts'), source);
const compiler = fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url));
// The compiler is a repository development dependency, but all SDK imports resolve
// exclusively from this clean consumer's installed tarball.
execFileSync(process.execPath, [compiler, '--strict', '--module', 'NodeNext', '--target', 'ES2022', '--outDir', 'out', 'smoke.ts'], { cwd: directory, stdio: 'inherit' });
const output = execFileSync(process.execPath, ['out/smoke.js'], { cwd: directory, encoding: 'utf8' });
assert.deepEqual(JSON.parse(output), { static: 70, static_plus_dynamic: 80 });
console.log(`Tarball JavaScript and TypeScript imports passed: ${directory}`);
