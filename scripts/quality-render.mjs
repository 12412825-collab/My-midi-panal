import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { unzipSync } from 'fflate';
import { decodeProject, encodeProject } from './project-codec.mjs';
import { demoVariants, referenceProjects } from './quality-projects.mjs';
import { studioBuildPath, studioPaths, studioPort } from './paths.mjs';

const paths = studioPaths();
const port = studioPort(process.argv.slice(2), 17629);
const origin = 'http://127.0.0.1:' + port;
const keyIndex = process.argv.indexOf('--label');
const runLabel = keyIndex < 0 ? 'quality-2.1' : process.argv[keyIndex + 1];
if (!/^[a-zA-Z0-9._-]{1,48}$/.test(runLabel) || runLabel.startsWith('.')) throw new Error('Invalid output label');
const output = path.join(paths.exports, runLabel);
const scratch = path.join(paths.caches, 'test', 'quality-' + randomUUID());
const { createStyleComparisonDemo, measureStyleMidi, styleComparisonRecipeIds } =
  await import(pathToFileURL(path.join(studioBuildPath(), 'bridge', 'director.mjs')).href);
await mkdir(paths.exports, { recursive: true });
await mkdir(output);
await mkdir(scratch, { recursive: true });

const children = [];
const control = spawn(process.execPath, ['scripts/dev.mjs', '--port', String(port)], {
  cwd: paths.app, env: { ...process.env, STUDIO_DATA_ROOT: scratch }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
});
control.stdout.on('data', chunk => children.push(chunk.toString()));
control.stderr.on('data', chunk => children.push(chunk.toString()));

async function waitForService() {
  for (let i = 0; i < 55; i++) {
    if (control.exitCode !== null || control.signalCode !== null) throw new Error(children.join(''));
    const response = await fetch(origin + '/', { signal: AbortSignal.timeout(900) }).catch(() => null);
    if (response?.ok && children.some(line => line.includes(origin))) return;
    await sleep(360);
  }
  throw new Error('Isolated project service did not start. ' + children.join(''));
}

const digest = data => createHash('sha256').update(data).digest('hex');
const db = value => value > 0 ? Number((20 * Math.log10(value)).toFixed(2)) : null;
function waveInfo(data) {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  assert.equal(data.readUInt16LE(22), 2);
  assert.equal(data.readUInt32LE(24), 44100);
  assert.equal(data.readUInt16LE(34), 16);
  assert.equal(data.readUInt32LE(40), data.length - 44);
  let peak = 0, clippedSamples = 0, energy = 0, side = 0, difference = 0, previous = 0;
  for (let offset = 44; offset + 3 < data.length; offset += 4) {
    const left = data.readInt16LE(offset);
    const right = data.readInt16LE(offset + 2);
    for (const sample of [left, right]) {
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
      if (sample >= 32767 || sample <= -32768) clippedSamples++;
    }
    const mono = (left + right) / 2;
    side += (left - right) ** 2 / 4;
    difference += (mono - previous) ** 2;
    previous = mono;
  }
  const frames = (data.length - 44) / 4;
  assert.ok(peak > 100, 'Unexpected silent render');
  assert.equal(clippedSamples, 0, 'Unexpected full-scale clipping');
  return {
    frames, seconds: +(frames / 44100).toFixed(3), peakDbfs: db(peak / 32768),
    rmsDbfs: db(Math.sqrt(energy / (frames * 2)) / 32768), clippedSamples,
    sideEnergyRatio: +(2 * side / energy).toFixed(5), transientRatio: +(2 * difference / energy).toFixed(5),
    pcmSha256: digest(data.subarray(44)),
  };
}

function fitWaveFrames(data, frames) {
  const length = frames * 4;
  if (data.length === length + 44) return data;
  const padded = Buffer.alloc(length + 44);
  data.copy(padded);
  padded.writeUInt32LE(length + 36, 4);
  padded.writeUInt32LE(length, 40);
  return padded;
}

function product(file) {
  const relative = path.relative(scratch, file);
  assert.ok(relative.startsWith('exports' + path.sep) && !relative.includes('..'));
  return file;
}

async function renderShort(page, project, dir) {
  const results = await page.evaluate(async ({ value, name }) => {
    const resource = location.origin;
    const { renderWav } = await import(resource + '/src/audio/index.ts');
    const { exportMidi } = await import(resource + '/src/project/midi.ts');
    const { saveStudioExport } = await import(resource + '/src/project/storage.ts');
    const audio = await renderWav(value);
    const wave = await saveStudioExport(name + '.wav', 'wav', audio.bytes);
    const midi = await saveStudioExport(name + '.mid', 'midi', exportMidi(value));
    return { wave: wave.path, midi: midi.path };
  }, { value: project, name: project.id });
  await mkdir(dir, { recursive: true });
  await rename(product(results.wave), path.join(dir, 'Stereo Mix.wav'));
  await rename(product(results.midi), path.join(dir, 'Music.mid'));
  await writeFile(path.join(dir, 'Project.msketch'), encodeProject(project));
  return waveInfo(await readFile(path.join(dir, 'Stereo Mix.wav')));
}

async function renderComplete(page, project, dir) {
  const file = await page.evaluate(async value => {
    const { exportAiPackage } = await import(location.origin + '/src/project/handoff.ts');
    return (await exportAiPackage(value, () => {})).path;
  }, project);
  await mkdir(path.join(dir, 'Stems'), { recursive: true });
  const archive = await readFile(product(file));
  const entries = unzipSync(archive);
  const mix = waveInfo(Buffer.from(entries['Stereo Mix.wav']));
  const tracks = [];
  for (const [key, bytes] of Object.entries(entries)) {
    const stem = /^Stems\/([^/\\]+\.wav)$/.exec(key);
    if (stem) {
      const info = waveInfo(Buffer.from(bytes));
      assert.equal(info.frames, mix.frames);
      tracks.push({ name: stem[1], ...info });
      await writeFile(path.join(dir, 'Stems', stem[1]), bytes);
    } else if (['Music.mid', 'Stereo Mix.wav', 'Project.msketch', 'Arrangement.json', 'AI Prompt.txt', 'StyleSpec.json', 'Original Tracks.mid'].includes(key)) {
      await writeFile(path.join(dir, key), bytes);
    }
  }
  assert.ok(tracks.length);
  assert.equal(Buffer.from(entries['Music.mid']).toString('ascii', 0, 4), 'MThd');
  await rename(product(file), path.join(dir, 'AI Package.zip'));
  return { ...mix, tracks };
}

const series = { version: 1, scope: '2.1 exports', output, styles: [], sound: [], demos: [], mix: null };
let browser;
try {
  await waitForService();
  browser = await chromium.launch({ channel: 'msedge', headless: true, downloadsPath: scratch, artifactsDir: scratch });
  const page = await browser.newPage();
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'MIDI Sketch Studio' }).waitFor();

  if (!process.argv.includes('--styles-only')) {
    for (const { id, project } of referenceProjects(createStyleComparisonDemo('jazz_trio'))) {
      const info = await renderShort(page, project, path.join(output, 'sound', id));
      const midiSignature = digest(JSON.stringify(project.tracks[0].notes));
      series.sound.push({ id, preset: project.tracks[0].preset, midiSignature, ...info });
      console.log(id + ' ' + info.peakDbfs + ' dBFS');
    }
    const three = series.sound.filter(item => ['jazz-grand', 'chorus-guitar', 'fuzz-guitar'].includes(item.preset));
    assert.equal(new Set(three.map(item => item.midiSignature)).size, 1);
    assert.equal(new Set(three.map(item => item.pcmSha256)).size, 3);
  }

  if (!process.argv.includes('--sound-only')) {
    for (const id of styleComparisonRecipeIds) {
      const project = createStyleComparisonDemo(id);
      const info = await renderShort(page, project, path.join(output, 'styles', id));
      series.styles.push({ id, midi: measureStyleMidi(project), ...info });
      console.log(id + ' ' + info.seconds + ' sec');
    }
    const common = Math.max(...series.styles.map(item => item.frames));
    assert.ok(series.styles.every(item => item.midi.bars === 16 && item.midi.bpm === 112));
    for (const style of series.styles) {
      const file = path.join(output, 'styles', style.id, 'Stereo Mix.wav');
      await writeFile(file, fitWaveFrames(await readFile(file), common));
      style.playbackFrames = common;
    }
  }

  if (!process.argv.includes('--sound-only') && !process.argv.includes('--styles-only')) {
    const originals = [
      { family: 'cold', name: 'Dreamy Post-Punk Demo.msketch' },
      { family: 'jazz', name: 'Jazz Trio Demo.msketch' },
    ];
    for (const source of originals) {
      const sourcePath = path.join(paths.projects, 'demos', source.name);
      const originalBytes = await readFile(sourcePath);
      const original = decodeProject(originalBytes.toString('utf8'));
      for (const choice of demoVariants(original, source.family)) {
        const info = await renderComplete(page, choice.project, path.join(output, 'demos', choice.id));
        series.demos.push({ id: choice.id, title: choice.project.name, originalSha256: digest(originalBytes), ...info });
        console.log(choice.project.name + ' ' + info.tracks.length + ' stems, ' + info.peakDbfs + ' dBFS');
      }
      assert.equal(digest(await readFile(sourcePath)), digest(originalBytes));
    }
    const mixSource = createStyleComparisonDemo('dream_pop');
    const proposal = await page.evaluate(async value => {
      const { recommendMix } = await import(location.origin + '/src/audio/index.ts');
      return recommendMix(value);
    }, mixSource);
    await renderShort(page, mixSource, path.join(output, 'mix', 'A-original'));
    await renderShort(page, proposal.project, path.join(output, 'mix', 'B-recommended'));
    series.mix = { before: proposal.before, after: proposal.after, changes: proposal.changes };
  }

  await writeFile(path.join(output, 'measurements.json'), JSON.stringify(series, null, 2) + '\n');
  console.log(output);
} finally {
  try { if (browser) await browser.close(); }
  finally { control.kill(); }
}
