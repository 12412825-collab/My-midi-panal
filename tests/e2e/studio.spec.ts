import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const { Midi } = createRequire(import.meta.url)('@tonejs/midi') as typeof import('@tonejs/midi');

type SimulatedMidi = Window & {
  studioMidi: { emit: (id: string, bytes: number[]) => void; state: (id: string, online: boolean) => void };
};

async function start(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'MIDI Sketch Studio' })).toBeVisible();
  const guide = page.getByRole('button', { name: '关闭新手引导' });
  if (await guide.isVisible()) await guide.click();
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function exportFile(page: Page, label: string) {
  await page.getByLabel('导出菜单', { exact: true }).click();
  const [result] = await Promise.all([page.waitForEvent('download'), button(page, label).click()]);
  return result;
}

test('simulated SMK25 selection, capture, sustain and reconnect', async ({ page }) => {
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
  await start(page);
  await button(page, '连接 MIDI').click();
  await expect(page.getByLabel('输入设备')).toHaveValue('main');
  await expect(page.getByText('已连接 SMK25', { exact: true })).toBeVisible();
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
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MIDI Sketch Studio' })).toBeVisible();
  await expect(page.getByTestId('track-button')).toHaveCount(5);
  await expect(volume).toHaveValue('79');
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-velocity', '81');
  await page.getByTestId('track-button').nth(4).click();
  await expect(page.getByLabel('轨道音色', { exact: true })).toHaveValue('electric');
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-pitch', '64');

  const midi = await exportFile(page, '导出 MIDI');
  const bytes = await readFile(await midi.path());
  const decoded = new Midi(bytes);
  expect(decoded.tracks.flatMap(track => track.notes.map(item => item.midi)).sort()).toEqual([61, 64]);
  expect(decoded.header.tempos[0].bpm).toBeCloseTo(110, 2);
  const wav = await exportFile(page, '导出 WAV');
  const pcm = await readFile(await wav.path());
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

  const backup = await exportFile(page, '备份工程');
  const fileInput = page.getByLabel('导入文件选择器', { exact: true });
  await fileInput.setInputFiles({ name: 'Round trip.mid', mimeType: 'audio/midi', buffer: bytes });
  await expect(page.getByText(/已导入 Round trip\.mid/)).toBeVisible();
  await expect(page.getByTestId('piano-note')).toHaveAttribute('data-pitch', '61');
  await fileInput.setInputFiles({ name: 'Backup.msketch', mimeType: 'application/json', buffer: await readFile(await backup.path()) });
  await expect(page.getByText('已从备份打开工程', { exact: true })).toBeVisible();
  await expect(page.getByTestId('track-button')).toHaveCount(5);
  expect(uncaught).toEqual([]);
});

test('desktop and narrow layouts preserve access to main controls', async ({ page }) => {
  await start(page);
  for (const [width, height] of [[1440, 900], [1366, 768], [560, 800]]) {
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

test('local piano samples load and the real-time output meter receives audio', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', record => {
    if (record.type() === 'error' && /Content Security Policy|Worker/i.test(record.text())) errors.push(record.text());
  });
  await start(page);
  const sample = page.waitForResponse(response => response.url().endsWith('/sounds/grand/C4.mp3'));
  await button(page, '测试声音').click();
  const meter = page.locator('.master .peak-meter span');
  await expect.poll(async () => meter.evaluate(node => {
    return Number(/scaleX\(([\d.]+)\)/.exec((node as HTMLElement).style.transform)?.[1] || 0);
  }), { intervals: [20, 40, 60, 80] }).toBeGreaterThan(.03);
  const local = await sample;
  expect(local.ok()).toBe(true);
  const rendered = await page.evaluate(async () => {
    const response = await fetch('/sounds/grand/C4.mp3');
    const offline = new OfflineAudioContext(1, 1, 44100);
    return (await offline.decodeAudioData(await response.arrayBuffer())).length;
  });
  expect(rendered).toBeGreaterThan(44_100);
  expect(errors).toEqual([]);
});
