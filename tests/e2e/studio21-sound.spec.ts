import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { studioPaths } from '../../scripts/paths.mjs';
import { createProject, createTrack, PPQ, type Instrument } from '../../src/project/model';

const programs: Array<{ preset: string; instrument: Instrument; pitches: number[] }> = [
  { preset: 'studio-grand', instrument: 'grand', pitches: [60, 64, 67] },
  { preset: 'jazz-grand', instrument: 'grand', pitches: [60, 64, 67] },
  { preset: 'warm-ep', instrument: 'electric', pitches: [60, 64, 67] },
  { preset: 'clean-guitar', instrument: 'lead', pitches: [57, 63, 69] },
  { preset: 'chorus-guitar', instrument: 'lead', pitches: [57, 63, 69] },
  { preset: 'overdrive-guitar', instrument: 'lead', pitches: [57, 63, 69] },
  { preset: 'fuzz-guitar', instrument: 'lead', pitches: [57, 63, 69] },
  { preset: 'round-bass', instrument: 'bass', pitches: [37, 40, 43] },
  { preset: 'upright-bass', instrument: 'bass', pitches: [37, 40, 43] },
  { preset: 'post-punk-drums', instrument: 'drums', pitches: [36, 38, 42] },
  { preset: 'jazz-brushes', instrument: 'drums', pitches: [36, 38, 42] },
];

function measureStem(data: Buffer) {
  expect(data.toString('ascii', 0, 4)).toBe('RIFF');
  expect(data.toString('ascii', 8, 12)).toBe('WAVE');
  expect(data.readUInt16LE(22)).toBe(2);
  expect(data.readUInt32LE(24)).toBe(44100);
  expect(data.readUInt16LE(34)).toBe(16);
  expect(data.readUInt32LE(40)).toBe(data.length - 44);
  const frames = (data.length - 44) / 4;
  let peak = 0;
  let power = 0;
  let side = 0;
  for (let offset = 44; offset < data.length; offset += 4) {
    const left = data.readInt16LE(offset) / 32768;
    const right = data.readInt16LE(offset + 2) / 32768;
    peak = Math.max(peak, Math.abs(left), Math.abs(right));
    power += (left * left + right * right) / 2;
    side += ((left - right) / 2) ** 2;
  }
  return {
    frames, peak, rms: Math.sqrt(power / frames), peakDbfs: 20 * Math.log10(peak),
    rmsDbfs: 10 * Math.log10(power / frames), stereoSideShare: side / Math.max(power, 1e-12),
    sha256: createHash('sha256').update(data.subarray(44)).digest('hex'),
  };
}

test('Studio 2.1 sound banks render audible distinct programs from a fixed MIDI phrase', async ({ page }, testInfo) => {
  test.slow();
  const project = createProject('Reference 2.1 sound bank');
  project.bpm = 120;
  project.masterVolume = .78;
  project.tracks = programs.map(({ preset, instrument, pitches }, index) => ({
    ...createTrack(index, instrument),
    name: preset, preset, volume: .76, reverb: 0, pan: 0,
    notes: pitches.map((pitch, offset) => ({
      id: preset + '-' + offset, pitch, start: offset * PPQ,
      duration: Math.round(PPQ * .80), velocity: [65, 96, 118][offset],
    })),
  }));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'MIDI Sketch Studio' })).toBeVisible();
  const guide = page.getByRole('button', { name: '关闭新手引导' });
  if (await guide.isVisible()) await guide.click();
  await page.getByLabel('导入文件选择器', { exact: true }).setInputFiles({
    name: 'reference-sound.msketch', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByText('已从备份打开工程', { exact: true })).toBeVisible();
  await page.getByLabel('导出菜单', { exact: true }).click();
  const sampleResponse = page.waitForResponse(response =>
    response.url().endsWith('/sounds/studio21/guitar-57-m.wav'), { timeout: 30_000 });
  await page.getByRole('button', { name: '保存分轨 WAV', exact: true }).click();
  expect((await sampleResponse).ok()).toBe(true);
  const sourceFrames = await page.evaluate(async () => {
    const wave = await fetch('/sounds/studio21/guitar-57-m.wav');
    const offline = new OfflineAudioContext(1, 1, 44100);
    return (await offline.decodeAudioData(await wave.arrayBuffer())).length;
  });
  expect(sourceFrames).toBeGreaterThan(44100);
  const status = page.getByRole('status').filter({ hasText: /^已导出 11 个分轨 · / });
  await expect(status).toBeVisible({ timeout: 80_000 });
  const first = (await status.textContent())?.replace(/^已导出 11 个分轨 · /, '').trim() ?? '';
  const testFolder = path.join(studioPaths().root, 'caches', 'test');
  expect(path.relative(testFolder, first).split(path.sep)[0]).toMatch(/^playwright-[\da-f-]{36}$/i);
  const directory = path.dirname(first);
  const files = (await readdir(directory)).filter(name => name.startsWith(project.name + ' - ') && name.endsWith('.wav'));
  expect(files).toHaveLength(programs.length);
  const evidence = [];
  for (const [index, program] of programs.entries()) {
    const tag = ' - ' + String(index + 1).padStart(2, '0') + ' - ';
    const name = files.find(file => file.includes(tag));
    expect(name).toBeTruthy();
    const result = measureStem(await readFile(path.join(directory, name!)));
    expect(result.peak).toBeGreaterThan(.004);
    expect(result.peak).toBeLessThan(.999);
    evidence.push({ preset: program.preset, ...result });
  }
  expect(new Set(evidence.map(item => item.frames)).size).toBe(1);
  expect(new Set(evidence.map(item => item.sha256)).size).toBe(programs.length);
  expect(evidence[4].stereoSideShare).toBeGreaterThan(evidence[3].stereoSideShare + .001);
  expect(errors).toEqual([]);
  await testInfo.attach('studio21-sound-metrics.json', {
    body: JSON.stringify(evidence, null, 2), contentType: 'application/json',
  });
});
