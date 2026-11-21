import { build } from 'vite';
import path from 'node:path';
import { studioBuildPath, studioPaths } from './paths.mjs';

await build({
  root: studioPaths().app,
  configFile: false,
  build: {
    ssr: 'src/director/index.ts',
    target: 'node22',
    outDir: path.join(studioBuildPath(), 'bridge'),
    rollupOptions: { output: { entryFileNames: 'director.mjs' } },
  },
});
