import { access, copyFile, mkdir } from 'node:fs/promises';

const studio = new URL('../../../apps/studio/src/', import.meta.url);
const target = new URL('../src/public-contract/', import.meta.url);
const files = ['trust-score', 'trust-score-response', 'trust-contract', 'trust-history', 'trust-v23', 'trust-input', 'mochi-contract'];

// MCPize uploads this package only. Its build uses the copies prepared in the checkout.
const inCheckout = await access(new URL('trust-score.ts', studio)).then(() => true, error => {
  if (error.code !== 'ENOENT') throw error;
  return false;
});
if (inCheckout) await mkdir(target, { recursive: true });
await Promise.all(files.map(name => {
  const filename = `${name}.ts`;
  const destination = new URL(filename, target);
  return inCheckout ? copyFile(new URL(filename, studio), destination) : access(destination);
}));
