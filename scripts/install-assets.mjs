import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assetManifest } from './resources.mjs';
import { studioPaths } from './paths.mjs';

const paths = studioPaths();
const folder = path.join(paths.assets, assetManifest.folder);
const offline = process.argv.includes('--offline');
let ready = 0;
let missing = 0;
await mkdir(folder, { recursive: true });

function valid(bytes, file) {
  return bytes?.length === file.bytes && createHash('sha256').update(bytes).digest('hex') === file.sha256;
}

for (const file of assetManifest.files) {
  const dest = path.join(folder, file.name);
  const existing = await readFile(dest).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) {
    if (!valid(existing, file)) throw new Error('Checksum mismatch; kept ' + dest + ' intact.');
  } else if (offline) {
    console.warn('Missing ' + file.name);
    missing++;
    continue;
  } else {
    const response = await fetch(new URL(file.name, assetManifest.download), { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error('Could not download ' + file.name + ' (HTTP ' + response.status + ')');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!valid(bytes, file)) throw new Error('Download checksum mismatch for ' + file.name);
    const temp = path.join(folder, '.install-' + randomUUID());
    await writeFile(temp, bytes, { flag: 'wx' });
    try {
      await link(temp, dest);
    } catch (error) {
      if (error.code !== 'EEXIST' || !valid(await readFile(dest), file)) throw error;
    } finally {
      await unlink(temp);
    }
  }
  ready++;
  console.log(ready + '/' + assetManifest.files.length + ' verified ' + file.name + ' · ' + file.bytes + ' bytes');
}
if (missing) {
  console.log('Piano samples are incomplete. The synthesizer is still usable. Run npm run assets:install when online.');
  process.exitCode = 2;
}
