import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const host = '127.0.0.1';
const port = 17626;
const address = host + ':' + port;
const url = 'http://' + address + '/';
const marker = 'midi-sketch-studio-v1';
const root = fileURLToPath(new URL('../dist', import.meta.url));
const open = process.argv.includes('--open');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.mid': 'audio/midi', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

if (!existsSync(path.join(root, 'index.html'))) {
  console.error('MIDI Sketch Studio has not been built. Run npm ci and npm run build.');
  process.exit(1);
}

function launchBrowser() {
  if (process.platform !== 'win32') return;
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(folder => path.join(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find(existsSync);
  if (!edge) {
    console.log('Open in Microsoft Edge: ' + url);
    return;
  }
  const child = spawn(edge, [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log('Open in Microsoft Edge: ' + url));
  child.unref();
}

const server = createServer(async (request, response) => {
  if (request.headers.host !== address) {
    response.writeHead(403).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-cache');
  response.setHeader('Permissions-Policy', 'midi=(self)');
  response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(request.method === 'HEAD' ? undefined : marker);
    return;
  }
  let file;
  try {
    const route = decodeURIComponent(new URL(request.url, url).pathname);
    file = path.resolve(root, route === '/' ? 'index.html' : '.' + route);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const type = mime[path.extname(file)];
  if (!file.startsWith(root + path.sep) || !type) {
    response.writeHead(404).end();
    return;
  }
  let size;
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('Expected a file');
    size = info.size;
  } catch {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': type, 'Content-Length': size });
  if (request.method === 'HEAD') response.end();
  else {
    const body = createReadStream(file);
    body.on('error', error => response.destroy(error));
    response.on('close', () => body.destroy());
    body.pipe(response);
  }
});

server.on('error', async error => {
  if (error.code === 'EADDRINUSE' && open) {
    try {
      const existing = await fetch(url + 'health', { signal: AbortSignal.timeout(1800) });
      if (existing.ok && await existing.text() === marker) {
        launchBrowser();
        return;
      }
    } catch {
      // A different app may own this port.
    }
  }
  console.error('MIDI Sketch Studio could not start: ' + error.message);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log('MIDI Sketch Studio: ' + url);
  if (open) launchBrowser();
});
