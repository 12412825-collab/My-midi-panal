import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { studioPaths } from '../../scripts/paths.mjs';
import type { Project } from '../../src/project/model';
import type { ProjectSnapshot } from '../../src/project/storage';

const { Midi } = createRequire(import.meta.url)('@tonejs/midi') as typeof import('@tonejs/midi');
const exportRoot = path.join(studioPaths().root, 'caches', 'test');

type SimulatedMidi = Window & {
  studioMidi: { emit: (id: string, bytes: number[]) => void; state: (id: string, online: boolean) => void };
};

async function start(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'MIDI Sketch Studio' })).toBeVisible();
  const guide = page.getByRole('button', { name: '关闭新手引导' });
  if (await guide.isVisible()) await guide.click();
  await page.getByLabel('项目菜单', { exact: true }).click();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/studio/active') && response.request().method() === 'POST' && response.ok()),
    button(page, '新建工程').click(),
  ]);
  await expect(page.getByText('已新建本地工程', { exact: true })).toBeVisible();
  const compose = button(page, 'Compose · 编曲');
  if (await compose.getAttribute('aria-pressed') !== 'true') await compose.click();
}

async function activeSnapshot(page: Page): Promise<ProjectSnapshot> {
  const result = await page.request.get('/api/studio/active');
  expect(result.ok()).toBe(true);
  return result.json() as Promise<ProjectSnapshot>;
}

async function cliBpm(snapshot: ProjectSnapshot, bpm: number, artifactFolder: string, dataRoot: string) {
  await mkdir(artifactFolder, { recursive: true });
  const patchFile = path.join(artifactFolder, 'codex-patch.json');
  await writeFile(patchFile, JSON.stringify({
    projectId: snapshot.project.id,
    baseRevision: snapshot.revision,
    edits: [{ op: 'project.set', set: { bpm } }],
  }));
  const result = await promisify(execFile)(process.execPath, [
    'scripts/studio-control.mjs', 'apply', snapshot.project.id, patchFile, '--base', String(snapshot.revision),
  ], { env: { ...process.env, STUDIO_DATA_ROOT: dataRoot } });
  return JSON.parse(result.stdout) as { revision: number };
}

test('shows an actual CLI revision, accepts it, and restores the original as a new revision', async ({ page }, info) => {
  await start(page);
  const initial = await activeSnapshot(page);
  const nextBpm = initial.project.bpm === 138 ? 139 : 138;
  const result = await cliBpm(initial, nextBpm, info.outputDir, path.dirname(info.project.outputDir));
  const trigger = page.getByRole('button', { name: '磁盘修订' });
  await expect(trigger).toContainText('修订 ' + result.revision + ' 待评审');
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue(String(initial.project.bpm));
  await trigger.click();
  const review = page.getByRole('dialog', { name: '磁盘修订与差异' });
  await expect(review.getByLabel('版本差异')).toContainText(initial.project.bpm + ' → ' + nextBpm + ' BPM');
  await review.getByRole('button', { name: '接受磁盘修订' }).click();
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue(String(nextBpm));
  await review.getByRole('button', { name: '选择恢复修订 ' + initial.revision, exact: true }).click();
  await review.getByRole('button', { name: '恢复修订 ' + initial.revision + ' 为新版本', exact: true }).click();
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue(String(initial.project.bpm));
  const restored = await activeSnapshot(page);
  expect(restored.revision).toBe(result.revision + 1);
  expect(restored.restoredFrom).toBe(initial.revision);
});

test('never silently replaces a dirty draft with a CLI update and saves a separate copy', async ({ page }, info) => {
  await start(page);
  const initial = await activeSnapshot(page);
  await page.route('**/api/studio/projects/' + initial.project.id, async route => {
    if (route.request().method() === 'POST') await route.abort();
    else await route.continue();
  });
  const bpm = page.getByLabel('BPM', { exact: true });
  await bpm.fill('147');
  await bpm.press('Tab');
  await expect(page.getByText('保存失败', { exact: true })).toBeVisible();
  const remote = await cliBpm(initial, 126, info.outputDir, path.dirname(info.project.outputDir));
  const trigger = page.getByRole('button', { name: '磁盘修订' });
  await expect(trigger).toContainText('修订 ' + remote.revision + ' 待评审');
  await expect(bpm).toHaveValue('147');
  await trigger.click();
  const review = page.getByRole('dialog', { name: '磁盘修订与差异' });
  await expect(review.getByRole('button', { name: '接受磁盘修订' })).toBeDisabled();
  await review.getByRole('button', { name: '保留我的版本为副本' }).click();
  await expect(page.getByLabel('项目菜单', { exact: true })).toContainText('我的副本');
  await expect(bpm).toHaveValue('147');
  const copied = await activeSnapshot(page);
  expect(copied.project.id).not.toBe(initial.project.id);
  expect(copied.project.bpm).toBe(147);
  const original = await page.request.get('/api/studio/projects/' + initial.project.id);
  expect((await original.json() as ProjectSnapshot).project.bpm).toBe(126);
});

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function exportFile(page: Page, label: string, prefix: string) {
  await page.getByLabel('导出菜单', { exact: true }).click();
  await button(page, label).click();
  const escaped = prefix.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
  const status = page.getByRole('status').filter({ hasText: new RegExp('^' + escaped) });
  await expect(status).toBeVisible({ timeout: 25_000 });
  const message = await status.textContent();
  const file = message?.split('\n')[0].slice(prefix.length).trim() || '';
  const relative = path.relative(exportRoot, file);
  expect(path.isAbsolute(file)).toBe(true);
  expect(relative.split(path.sep)[0]).toMatch(/^playwright-[\da-f-]{36}$/i);
  expect(relative.split(path.sep)).toContain('exports');
  return { file, message };
}

function inspectWav(pcm: Buffer) {
  expect(pcm.toString('ascii', 0, 4)).toBe('RIFF');
  expect(pcm.toString('ascii', 8, 12)).toBe('WAVE');
  expect(pcm.readUInt16LE(22)).toBe(2);
  expect(pcm.readUInt32LE(24)).toBe(44100);
  expect(pcm.readUInt16LE(34)).toBe(16);
  expect(pcm.readUInt32LE(40)).toBe(pcm.length - 44);
  let peak = 0;
  for (let offset = 44; offset < pcm.length; offset += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(offset)));
  expect(peak).toBeGreaterThan(160);
  expect(peak).toBeLessThan(32767);
  return (pcm.length - 44) / 4;
}

async function simulateSmk(page: Page) {
  await page.addInitScript(() => {
    class Port extends EventTarget {
      state = 'connected';
      constructor(readonly id: string, readonly name: string) { super(); }
      async open() { return this; }
      async close() { return this; }
    }
    const ports = [new Port('alt', 'MIDIIN2 (SMK25)'), new Port('main', 'SMK25'), new Port('duplicate', 'SMK25')];
    const access = Object.assign(new EventTarget(), { inputs: new Map(ports.map(port => [port.id, port])) });
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
    (window as unknown as SimulatedMidi).studioMidi = {
      emit(id, bytes) {
        const event = Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) });
        access.inputs.get(id)?.dispatchEvent(event);
      },
      state(id, online) {
        const port = access.inputs.get(id);
        if (port) port.state = online ? 'connected' : 'disconnected';
        access.dispatchEvent(new Event('statechange'));
      },
    };
  });
}

test('simulated SMK25 selection, capture, sustain and reconnect', async ({ page }) => {
  await simulateSmk(page);
  await start(page);
  await button(page, '连接 MIDI').click();
  await expect(page.getByLabel('输入设备')).toHaveValue('main');
  await expect(page.getByText('已连接 SMK25', { exact: true })).toBeVisible();
  await page.getByText('MIDI Learn', { exact: true }).click();
  await page.getByLabel('MIDI 学习目标').selectOption('master-volume');
  await button(page, '开始绑定').click();
  await page.evaluate(() => (window as unknown as SimulatedMidi).studioMidi.emit('main', [0xb0, 74, 101]));
  await expect(page.getByText('已将收到的 MIDI 控件绑定到 master-volume', { exact: true })).toBeVisible();
  await page.evaluate(() => (window as unknown as SimulatedMidi).studioMidi.emit('main', [0xb0, 74, 64]));
  await expect(page.getByRole('slider', { name: '主音量', exact: true })).toHaveValue('50');
  await button(page, '预备拍').click();
  await button(page, '录制').click();
  await expect(button(page, '结束录制')).toBeVisible();
  await page.evaluate(() => {
    const midi = (window as unknown as SimulatedMidi).studioMidi;
    midi.emit('duplicate', [0x90, 71, 127]);
    midi.emit('main', [0x90, 60, 92]);
    midi.emit('main', [0x90, 64, 104]);
  });
  await expect(page.getByText('E4 · 力度 104', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const midi = (window as unknown as SimulatedMidi).studioMidi;
    midi.emit('main', [0xb0, 64, 127]);
    midi.emit('main', [0x90, 60, 0]);
    midi.emit('main', [0x80, 64, 5]);
  });
  await expect(page.getByText('延音踏板按下', { exact: true })).toBeVisible();
  await page.evaluate(() => (window as unknown as SimulatedMidi).studioMidi.state('main', false));
  await expect(button(page, '录制')).toBeVisible();
  await expect(page.getByTestId('piano-note')).toHaveCount(2);
  await page.evaluate(() => (window as unknown as SimulatedMidi).studioMidi.state('main', true));
  await expect(page.getByLabel('输入设备')).toHaveValue('main');
  await page.getByLabel('输入设备').selectOption('alt');
  await expect(page.getByText('已连接 MIDIIN2 (SMK25)', { exact: true })).toBeVisible();
});

test('hardware diagnostics and learned Pad route capture separate drums and piano from simulated SMK25', async ({ page }) => {
  await simulateSmk(page);
  await start(page);
  await button(page, '硬件诊断').click();
  const dialog = page.getByRole('dialog', { name: '硬件诊断' });
  const connect = dialog.getByRole('button', { name: '连接 MIDI', exact: true });
  if (await connect.isVisible()) await connect.click();
  await expect(dialog.getByTestId('midi-permission')).toHaveText('已允许');
  await expect(dialog.getByTestId('diagnostics-device')).toHaveText('SMK25');
  await dialog.getByRole('button', { name: '测试音频' }).click();
  await expect(dialog.getByTestId('audio-context-state')).toContainText('running');
  await expect(dialog.getByTestId('audio-test-result')).toContainText('已测得输出峰值');

  await page.evaluate(() => {
    const midi = (window as unknown as SimulatedMidi).studioMidi;
    for (const bytes of [[0x90, 60, 76], [0x90, 60, 0], [0xb0, 64, 127], [0xb0, 64, 0], [0xb0, 74, 88], [0xe0, 9, 81]]) {
      midi.emit('main', bytes);
    }
  });
  const trace = dialog.getByTestId('midi-trace');
  await expect(trace.getByRole('cell', { name: 'Note On', exact: true })).toBeVisible();
  await expect(trace.getByRole('cell', { name: 'Note Off', exact: true })).toBeVisible();
  await expect(trace.getByRole('cell', { name: '音符 60 · 力度 76' })).toBeVisible();
  await expect(trace.getByRole('cell', { name: 'CC74 · 值 88' })).toBeVisible();
  await expect(trace.getByRole('cell', { name: 'CC64 · 127 · 踏板按下' })).toBeVisible();
  await expect(trace.getByRole('cell', { name: 'Pitch Bend', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '关闭诊断' }).click();
  await expect(dialog).toHaveCount(0);

  const before = await activeSnapshot(page);
  const drums = before.project.tracks.find(track => track.instrument === 'drums');
  expect(drums).toBeTruthy();
  await page.getByText('MIDI Learn', { exact: true }).click();
  await page.getByTestId('pad-track-select').selectOption(drums!.id);
  await page.getByLabel('MIDI 学习目标').selectOption('pad-kick');
  await button(page, '开始绑定').click();
  await page.evaluate(() => {
    const midi = (window as unknown as SimulatedMidi).studioMidi;
    midi.emit('main', [0x99, 72, 100]);
    midi.emit('main', [0x89, 72, 0]);
  });
  await expect(page.getByText('Note 10/72 · Pad · 底鼓', { exact: true })).toBeVisible();
  await expect(page.getByTestId('track-button').first()).toHaveAttribute('aria-pressed', 'true');
  await button(page, '预备拍').click();
  await button(page, '录制').click();
  await expect(button(page, '结束录制')).toBeVisible();
  await page.evaluate(() => {
    const midi = (window as unknown as SimulatedMidi).studioMidi;
    midi.emit('main', [0x90, 60, 73]);
    midi.emit('main', [0x99, 72, 112]);
  });
  await expect(page.getByText(/Pad 底鼓 · 力度 112/).first()).toBeVisible();
  await page.evaluate(() => (window as unknown as SimulatedMidi).studioMidi.emit('main', [0x89, 72, 0]));
  // Leave the piano held. Stop must close it and persist both tracks in one take.
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' &&
      response.url().endsWith('/api/studio/projects/' + before.project.id) && response.ok()),
    button(page, '结束录制').click(),
  ]);
  const after = await activeSnapshot(page);
  expect(after.project.tracks[0].notes).toMatchObject([{ pitch: 60, velocity: 73 }]);
  expect(after.project.tracks.find(track => track.id === drums!.id)?.notes).toMatchObject([{ pitch: 36, velocity: 112 }]);
  await expect(page.getByTestId('track-button').first()).toHaveAttribute('aria-pressed', 'true');
});

test('record, drag, resize, mix, restore and export a real WAV in Edge', async ({ page }) => {
  const uncaught: string[] = [];
  page.on('pageerror', error => uncaught.push(error.message));
  await start(page);
  await expect(page.getByTestId('track-button')).toHaveCount(4);
  await button(page, '预备拍').click();
  await button(page, '屏幕琴键').click();
  await button(page, '录制').click();
  await expect(button(page, '结束录制')).toBeVisible();
  await page.getByTestId('screen-key-60').click({ delay: 175 });
  await button(page, '停止').click();
  const note = page.getByTestId('piano-note').first();
  await expect(note).toHaveAttribute('data-pitch', '60');
  const initial = Number(await note.getAttribute('data-start'));
  await note.scrollIntoViewIfNeeded();
  const bounds = await note.boundingBox();
  if (!bounds) throw new Error('Note could not be positioned');
  await page.mouse.move(bounds.x + 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 32, bounds.y - 11, { steps: 6 });
  await page.mouse.up();
  await expect(note).toHaveAttribute('data-pitch', '61');
  expect(Number(await note.getAttribute('data-start'))).toBeGreaterThan(initial);
  const duration = Number(await note.getAttribute('data-duration'));
  const edge = await note.locator('[data-resize]').boundingBox();
  if (!edge) throw new Error('Missing resize handle');
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 58, edge.y + edge.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(Number(await note.getAttribute('data-duration'))).toBeGreaterThan(duration);
  await page.getByRole('spinbutton', { name: '力度' }).fill('81');
  await page.getByRole('spinbutton', { name: '力度' }).press('Enter');
  await expect(note).toHaveAttribute('data-velocity', '81');
  await button(page, '撤销').click();
  await expect(note).toHaveAttribute('data-velocity', '98');
  await button(page, '重做').click();
  await expect(note).toHaveAttribute('data-velocity', '81');

  await button(page, '添加轨道').click();
  await expect(page.getByTestId('track-button')).toHaveCount(5);
  await page.getByLabel('轨道音色', { exact: true }).selectOption('electric');
  await button(page, '录制').click();
  await expect(button(page, '结束录制')).toBeVisible();
  await page.getByTestId('screen-key-64').click({ delay: 175 });
  await button(page, '停止').click();
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-pitch', '64');
  const volume = page.getByRole('slider', { name: '主音量', exact: true });
  await volume.focus();
  await volume.press('ArrowLeft');
  await expect(volume).toHaveValue('79');
  await button(page, '播放').click();
  await expect(button(page, '暂停')).toBeVisible();
  await button(page, '暂停').click();
  await expect(button(page, '播放')).toBeVisible();
  await button(page, '停止').click();
  await expect(page.getByText('已保存到工作盘', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MIDI Sketch Studio' })).toBeVisible();
  const compose = button(page, 'Compose · 编曲');
  if (await compose.getAttribute('aria-pressed') !== 'true') await compose.click();
  await expect(page.getByTestId('track-button')).toHaveCount(5);
  await expect(volume).toHaveValue('79');
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-velocity', '81');
  await page.getByTestId('track-button').nth(4).click();
  await expect(page.getByLabel('轨道音色', { exact: true })).toHaveValue('electric');
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-pitch', '64');

  const midi = await exportFile(page, '导出 MIDI', '已导出 MIDI · ');
  const bytes = await readFile(midi.file);
  const decoded = new Midi(bytes);
  expect(decoded.tracks.flatMap(track => track.notes.map(item => item.midi)).sort()).toEqual([61, 64]);
  expect(decoded.header.tempos[0].bpm).toBeCloseTo(110, 2);
  const wav = await exportFile(page, '导出 WAV', '已导出 WAV · ');
  expect(wav.message).toMatch(/峰值 -?[\d.]+ dBFS/);
  const frames = inspectWav(await readFile(wav.file));

  const stems = await exportFile(page, '保存分轨 WAV', '已导出 2 个分轨 · ');
  const folder = path.dirname(stems.file);
  const stemName = path.basename(stems.file);
  const stemProject = stemName.match(/^(.+?) - 01 - /)?.[1];
  expect(stemProject).toBeTruthy();
  const stemFiles = (await readdir(folder)).filter(file => file.startsWith(stemProject + ' - ') && file.endsWith('.wav'));
  expect(stemFiles).toHaveLength(2);
  for (const file of stemFiles) expect(inspectWav(await readFile(path.join(folder, file)))).toBe(frames);

  const backup = await exportFile(page, '备份工程', '已备份工程 · ');
  const fileInput = page.getByLabel('导入文件选择器', { exact: true });
  await fileInput.setInputFiles({ name: 'Round trip.mid', mimeType: 'audio/midi', buffer: bytes });
  await expect(page.getByText(/已导入 Round trip\.mid/)).toBeVisible();
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-pitch', '61');
  await fileInput.setInputFiles({ name: 'Backup.msketch', mimeType: 'application/json', buffer: await readFile(backup.file) });
  await expect(page.getByText('已从备份打开工程', { exact: true })).toBeVisible();
  await expect(page.getByTestId('track-button')).toHaveCount(5);
  expect(uncaught).toEqual([]);
});

test('desktop and narrow layouts preserve access to main controls', async ({ page }) => {
  await start(page);
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [560, 800]]) {
    await page.setViewportSize({ width, height });
    await expect(button(page, '录制')).toBeVisible();
    await expect(page.getByRole('region', { name: '钢琴卷帘' })).toBeVisible();
    await expect(page.getByRole('region', { name: '混音台' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  }
});

test('genre sound profiles, editable accompaniment and project library', async ({ page }) => {
  await start(page);
  await page.getByLabel('项目菜单', { exact: true }).click();
  await button(page, '打开 Lo-fi 示例').click();
  await expect(page.getByLabel('项目菜单', { exact: true })).toContainText('Midnight Letters');
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('84');
  await expect(page.getByTestId('piano-note').first()).toBeVisible();
  await page.getByLabel('曲风预设', { exact: true }).selectOption('funk');
  await button(page, '套用音色').click();
  await expect(page.getByLabel('轨道音色', { exact: true })).toHaveValue('electric');
  await expect(page.getByRole('slider', { name: '混响 钢琴主题', exact: true })).toHaveValue('7');
  await expect(page.getByTestId('piano-note').first()).toHaveAttribute('data-pitch', '72');
  const priorCount = await page.getByTestId('track-button').count();
  await button(page, '添加伴奏').click();
  expect(await page.getByTestId('track-button').count()).toBeGreaterThan(priorCount);
  await expect(page.getByText('已添加独立伴奏轨道，可在钢琴卷帘中继续修改。')).toBeVisible();
  await button(page, '循环').click();
  await expect(button(page, '循环')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '节拍器').click();
  await expect(button(page, '节拍器')).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('项目菜单', { exact: true }).click();
  await button(page, '新建工程').click();
  await expect(page.getByTestId('track-button')).toHaveCount(4);
  await page.getByLabel('项目菜单', { exact: true }).click();
  await button(page, 'Midnight Letters').click();
  await expect(page.getByLabel('项目菜单', { exact: true })).toContainText('Midnight Letters');
  await expect(page.getByLabel('轨道音色', { exact: true })).toHaveValue('electric');
});

test('local piano samples load and a held screen note drives the real-time meter', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', record => {
    if (record.type() === 'error' && /Content Security Policy|Worker/i.test(record.text())) errors.push(record.text());
  });
  await start(page);
  const sample = page.waitForResponse(response => response.url().endsWith('/sounds/grand/C4.mp3'));
  await button(page, '测试声音').click();
  const local = await sample;
  expect(local.ok()).toBe(true);
  const rendered = await page.evaluate(async () => {
    const response = await fetch('/sounds/grand/C4.mp3');
    const offline = new OfflineAudioContext(1, 1, 44100);
    return (await offline.decodeAudioData(await response.arrayBuffer())).length;
  });
  expect(rendered).toBeGreaterThan(44_100);

  // A sustained patch avoids relying on the short audition signal being visible
  // during a polling window when the browser or CPU is busy.
  await page.getByLabel('轨道音色', { exact: true }).selectOption('pad');
  await button(page, '屏幕琴键').click();
  await page.getByTestId('screen-key-60').hover();
  await page.mouse.down();
  try {
    const meter = page.locator('.master .peak-meter span');
    await expect.poll(async () => meter.evaluate(node => {
      return Number(/scaleX\(([\d.]+)\)/.exec((node as HTMLElement).style.transform)?.[1] || 0);
    }), { intervals: [50, 100, 150, 250] }).toBeGreaterThan(.03);
  } finally {
    await page.mouse.up();
  }
  expect(errors).toEqual([]);
});

test('Music Director opens distinct editable original demos and saves their recipes', async ({ page }) => {
  await start(page);
  await button(page, 'Music Director').click();
  const director = page.getByRole('complementary', { name: 'Music Director', exact: true });
  await expect(director).toBeVisible();
  await director.getByRole('button', { name: 'Dreamy Post-Punk Demo', exact: true }).click();
  await expect(page.getByText('已打开可编辑的原创示例。', { exact: true })).toBeVisible();
  const dreamyFile = await exportFile(page, '备份工程', '已备份工程 · ');
  const dreamy = JSON.parse(await readFile(dreamyFile.file, 'utf8')) as Project;
  expect(dreamy.director?.spec.genre).toBe('Post-Punk');
  const dreamyTracks = dreamy.tracks.filter(track => track.notes.length);
  expect(dreamyTracks.length).toBeGreaterThanOrEqual(5);
  expect(dreamyTracks.map(track => track.preset)).toEqual(expect.arrayContaining(['chorus-guitar', 'fuzz-guitar']));

  await director.getByRole('button', { name: 'Jazz Trio Demo', exact: true }).click();
  await expect(page.getByText('已打开可编辑的原创示例。', { exact: true })).toBeVisible();
  const jazzFile = await exportFile(page, '备份工程', '已备份工程 · ');
  const jazz = JSON.parse(await readFile(jazzFile.file, 'utf8')) as Project;
  expect(jazz.id).not.toBe(dreamy.id);
  expect(jazz.director?.spec.genre).toBe('Jazz Trio');
  const jazzTracks = jazz.tracks.filter(track => track.notes.length);
  expect(jazzTracks.map(track => track.instrument)).toEqual(expect.arrayContaining(['grand', 'bass', 'drums']));
  expect(jazzTracks.map(track => track.preset)).toEqual(expect.arrayContaining(['jazz-grand', 'upright-bass', 'jazz-brushes']));
});

test('Music Director previews, preserves a recorded melody, applies and undoes a local StyleSpec', async ({ page }) => {
  await start(page);
  const tracks = page.getByTestId('track-button');
  await expect(tracks).toHaveCount(4);
  await button(page, '预备拍').click();
  await button(page, '屏幕琴键').click();
  await button(page, '录制').click();
  await expect(button(page, '结束录制')).toBeVisible();
  await page.getByTestId('screen-key-60').click({ delay: 145 });
  await button(page, '停止').click();
  await button(page, '关闭屏幕琴键').click();
  const melody = page.getByTestId('piano-note');
  await expect(melody).toHaveCount(1);
  const baseline = await melody.evaluate(note => {
    const data = (note as HTMLElement).dataset;
    return [data.pitch, data.start, data.duration, data.velocity];
  });
  await button(page, 'Music Director').click();
  const director = page.getByRole('complementary', { name: 'Music Director', exact: true });
  await director.getByLabel('描述想听到的音乐').fill('梦幻忧郁的后朋克，8 小节，126 BPM，A 小调。贝斯突出，带 Chorus 吉他。');
  await director.getByRole('button', { name: '解析描述' }).click();
  await expect(director.getByRole('region', { name: '曲风预览' })).toContainText('Post-Punk');
  await expect(director.getByRole('region', { name: '曲风预览' })).toContainText('126 BPM');
  await director.getByRole('button', { name: '预览编曲' }).click();
  await expect(director.getByRole('heading', { name: '改动预览' })).toBeVisible();
  await expect(tracks).toHaveCount(4);
  await director.getByRole('button', { name: '应用到工程' }).click();
  await expect(page.getByText('已应用编曲。撤销可恢复整次修改。', { exact: true })).toBeVisible();
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('126');
  await expect.poll(() => tracks.count()).toBeGreaterThan(4);
  await expect(tracks.first()).toContainText('锁定');
  await expect(melody).toHaveCount(1);
  expect(await melody.evaluate(note => {
    const data = (note as HTMLElement).dataset;
    return [data.pitch, data.start, data.duration, data.velocity];
  })).toEqual(baseline);
  await director.getByRole('button', { name: '关闭 Music Director', exact: true }).click();
  await button(page, '撤销').click();
  await expect(tracks).toHaveCount(4);
  await expect(tracks.first()).not.toContainText('锁定');
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('110');
});
