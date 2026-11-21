import { createServer } from 'vite';
import { studioPaths, studioPort } from './paths.mjs';
import { createResourceHandler } from './resources.mjs';
import { createStorageHandler } from './storage.mjs';

const paths = studioPaths();
const port = studioPort();
const origin = 'http://127.0.0.1:' + port;
const address = new URL(origin).host;
const assets = createResourceHandler(paths);
const storage = createStorageHandler({ ...paths, origin });
const server = await createServer({
  root: paths.app,
  server: { host: '127.0.0.1', port, strictPort: true },
  plugins: [{
    name: 'studio-local-files',
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        if (request.headers.host !== address) {
          response.writeHead(403).end();
          return;
        }
        void (async () => {
          if (await assets(request, response) || await storage(request, response)) return;
          next();
        })().catch(next);
      });
    },
  }],
});
await server.listen();
server.printUrls();
