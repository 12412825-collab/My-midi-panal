import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export const assetManifest = JSON.parse(await readFile(new URL('assets.json', import.meta.url), 'utf8'));
export const studio21Manifest = await readFile(new URL('../src/audio/studio21-assets.json', import.meta.url), 'utf8')
  .then(JSON.parse, error => error.code === 'ENOENT' ? { files: [] } : Promise.reject(error));

export function createResourceHandler(paths) {
  const folder = path.join(paths.assets, assetManifest.folder);
  const studio21Folder = path.join(paths.assets, studio21Manifest.folder ?? 'samples/studio21');
  const files = new Map(assetManifest.files.map(file => [file.name, file]));
  const studio21 = new Map(studio21Manifest.files
    .filter(file => typeof file.name === 'string' && /^[A-Za-z0-9_-]+\.wav$/.test(file.name) && Number.isSafeInteger(file.bytes))
    .map(file => [file.name, file]));
  return async (request, response) => {
    const url = request.url?.split('?')[0];
    if (url === '/api/studio/resources' && request.method === 'GET') {
      const list = (entries, directory) => Promise.all(entries.map(async file => ({
        name: file.name, bytes: file.bytes,
        installed: await stat(path.join(directory, file.name)).then(info => info.isFile() && info.size === file.bytes, () => false),
      })));
      const [resources, palette] = await Promise.all([list(assetManifest.files, folder), list([...studio21.values()], studio21Folder)]);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({
        version: assetManifest.version, name: assetManifest.name, license: assetManifest.license,
        total: resources.length, installed: resources.filter(file => file.installed).length, files: resources,
        studio21: { total: palette.length, installed: palette.filter(file => file.installed).length, files: palette },
      }));
      return true;
    }
    const extra = url?.startsWith('/sounds/studio21/');
    if (!extra && !url?.startsWith('/sounds/grand/')) return false;
    const prefix = extra ? '/sounds/studio21/' : '/sounds/grand/';
    const entry = (extra ? studio21 : files).get(url.slice(prefix.length));
    if (!entry || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(404).end();
      return true;
    }
    const file = path.join(extra ? studio21Folder : folder, entry.name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size !== entry.bytes) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Sample unavailable. The studio uses its synthesized fallback.');
      return true;
    }
    response.writeHead(200, { 'Content-Type': extra ? 'audio/wav' : 'audio/mpeg', 'Content-Length': info.size, 'Cache-Control': 'no-cache' });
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
