import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export const assetManifest = JSON.parse(await readFile(new URL('assets.json', import.meta.url), 'utf8'));

export function createResourceHandler(paths) {
  const folder = path.join(paths.assets, assetManifest.folder);
  const files = new Map(assetManifest.files.map(file => [file.name, file]));
  return async (request, response) => {
    const url = request.url?.split('?')[0];
    if (url === '/api/studio/resources' && request.method === 'GET') {
      const resources = await Promise.all(assetManifest.files.map(async file => ({
        name: file.name, bytes: file.bytes,
        installed: await stat(path.join(folder, file.name)).then(info => info.isFile() && info.size === file.bytes, () => false),
      })));
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({
        version: assetManifest.version, name: assetManifest.name, license: assetManifest.license,
        total: resources.length, installed: resources.filter(file => file.installed).length, files: resources,
      }));
      return true;
    }
    if (!url?.startsWith('/sounds/grand/')) return false;
    const entry = files.get(url.slice('/sounds/grand/'.length));
    if (!entry || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(404).end();
      return true;
    }
    const file = path.join(folder, entry.name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size !== entry.bytes) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Piano sample unavailable. The studio uses its synthesized fallback.');
      return true;
    }
    response.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': info.size, 'Cache-Control': 'no-cache' });
    if (request.method === 'HEAD') response.end();
    else {
      const stream = createReadStream(file);
      stream.on('error', error => response.destroy(error));
      response.on('close', () => stream.destroy());
      stream.pipe(response);
    }
    return true;
  };
}
