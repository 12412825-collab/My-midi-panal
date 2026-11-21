import { build } from 'vite';
import { studioPaths } from './paths.mjs';

await build({
  root: studioPaths().app,
  configFile: false,
  build: {
    ssr: 'src/director/index.ts',
    target: 'node22',
    outDir: 'dist/bridge',
    rollupOptions: { output: { entryFileNames: 'director.mjs' } },
  },
});
