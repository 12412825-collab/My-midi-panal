import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: '127.0.0.1', port: 17626, strictPort: true },
  preview: { host: '127.0.0.1', port: 17626, strictPort: true },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/')
            || id.includes('/node_modules/scheduler/')) return 'react';
          return undefined;
        },
      },
    },
  },
});
