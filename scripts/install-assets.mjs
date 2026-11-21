import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assetManifest, studio21Manifest } from './resources.mjs';
import { studioPaths } from './paths.mjs';

const paths = studioPaths();
const offline = process.argv.includes('--offline');
const banks = [assetManifest, studio21Manifest].filter(bank => bank.files.length);
const total = banks.reduce((count, bank) => count + bank.files.length, 0);
let ready = 0;
let missing = 0;

function valid(bytes, file) {
  return bytes?.length === file.bytes && createHash('sha256').update(bytes).digest('hex') === file.sha256;
}

async function installFile(folder, file, bank) {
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
    return;
  } else {
    const source = file.url ?? new URL(file.name, bank.download);
    const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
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
  console.log(ready + '/' + total + ' verified ' + file.name + ' · ' + file.bytes + ' bytes');
}

for (const bank of banks) {
  const folder = path.join(paths.assets, bank.folder);
  await mkdir(folder, { recursive: true });
  for (const file of bank.files) await installFile(folder, file, bank);
}

if (missing) {
  console.log('Samples are incomplete. Synthesized fallbacks remain playable. Run npm run assets:install when online.');
  process.exitCode = 2;
}
