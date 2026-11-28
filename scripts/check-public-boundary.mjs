import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const privateSource = /(?:^|\/)(?:Scoring_System|Trust_Service|score_mcp_servers|score_worker\.py)(?:\/|$)|^apps\/studio\/server\/policies\/|^apps\/studio\/src\/data\/[^/]*trust[^/]*\.json$/u;
const privateData = /\b(?:configured_weight|v23_point_basis|deepinfra_api_key|AGENTOPIA_EDGE_TOKEN|AGENTOPIA_TRUST_SERVICE_TOKEN)\b/u;

if (existsSync('.git')) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
  const blocked = files.find(file => privateSource.test(file));
  if (blocked) throw new Error(`Private scoring source is tracked in the public repository: ${blocked}`);
}

const allowedAsset = /(?:^\/index\.html$|^\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|svg|png|webp|woff2)$)/u;
for (const entry of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (entry.isDirectory() && entry.name === 'assets' && entry.parentPath === 'dist') continue;
  const path = join(entry.parentPath, entry.name);
  if (!entry.isFile() || !allowedAsset.test(path.slice('dist'.length))) {
    throw new Error(`Unexpected file in the public Studio build: ${path}`);
  }
  if (/\.(?:html|js|css|svg)$/u.test(path) && privateData.test(readFileSync(path, 'utf8'))) {
    throw new Error(`Private scoring or deployment data marker in the public Studio build: ${path}`);
  }
}
