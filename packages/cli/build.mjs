import { build } from 'vite';
import { chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
await build({
  configFile: false,
  root,
  publicDir: false,
  build: {
    target: 'node20',
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    lib: { entry: `${root}src/bin.ts`, formats: ['es'], fileName: () => 'agentopia.js' },
    rollupOptions: {
      external: id => id.startsWith('node:'),
      output: { banner: '#!/usr/bin/env node' },
    },
  },
});
await chmod(`${root}dist/agentopia.js`, 0o755);
