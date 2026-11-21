import { expect, test, type Page, type Request } from '@playwright/test';
import { createProject, createTrack, PPQ, type Project } from '../../src/project/model';
import type { ProjectSnapshot } from '../../src/project/storage';

const projectName = 'Studio 2.1 · A/B 混音验收';

function referenceProject(): Project {
  const project = createProject(projectName);
  const piano = createTrack(0, 'electric');
  const bass = createTrack(1, 'bass');
  project.bpm = 108;
  project.masterVolume = 0.29;
  project.tracks = [
    {
      ...piano, name: '参考电钢琴', preset: 'warm-ep', volume: 0.76, reverb: 0.09,
      notes: [60, 64, 67, 71, 69, 67, 64, 62].map((pitch, index) => ({
        id: 'piano-' + index, pitch, start: index * PPQ, duration: Math.round(PPQ * 0.78), velocity: 98,
      })),
    },
    {
      ...bass, name: '锁定贝斯', preset: 'round-bass', volume: 0.61, pan: 0, reverb: 0.04, locked: true,
      notes: [36, 41, 43, 38].map((pitch, index) => ({
        id: 'bass-' + index, pitch, start: index * PPQ * 2, duration: Math.round(PPQ * 1.62), velocity: 93,
      })),
    },
  ];
  return project;
}

function projectWrite(request: Request, id?: string): boolean {
  if (request.method() !== 'POST') return false;
  const path = new URL(request.url()).pathname;
  return id ? path === '/api/studio/projects/' + id : /^\/api\/studio\/projects\/[^/]+$/.test(path);
}

function projectContent(project: Project): Project {
  return { ...project, updatedAt: 0 };
}

async function diskProject(page: Page, id: string): Promise<ProjectSnapshot> {
  const response = await page.request.get('/api/studio/projects/' + id);
  expect(response.ok()).toBe(true);
  return response.json() as Promise<ProjectSnapshot>;
}

test('Studio 2.1 mix A/B audition is read-only until applying and undo preserves the original mix', async ({ page }, info) => {
  test.slow();
  await page.addInitScript(() => Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined }));
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'MIDI Sketch Studio' })).toBeVisible();
  const guide = page.getByRole('button', { name: '关闭新手引导' });
  if (await guide.isVisible()) await guide.click();

  const imported = page.waitForResponse(response => response.ok() && projectWrite(response.request()) &&
    response.request().postDataJSON()?.project?.name === projectName);
  await page.getByLabel('导入文件选择器', { exact: true }).setInputFiles({
    name: 'mix-reference.msketch', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(referenceProject())),
  });
  const before = await (await imported).json() as ProjectSnapshot;
  const id = before.project.id;
  await expect(page.getByLabel('项目菜单', { exact: true })).toContainText(projectName);
  await expect(page.getByLabel('乐器预设')).toHaveValue('warm-ep');

  let writes = 0;
  page.on('request', request => { if (projectWrite(request, id)) writes++; });
  await page.getByRole('button', { name: 'Mix & Export · 混音导出', exact: true }).click();
  await expect(page.getByRole('region', { name: '音色效果' }).getByRole('slider', { name: 'Tone · 亮度' })).toBeVisible();
  await page.getByRole('button', { name: '建议混音', exact: true }).click();
  const panel = page.getByRole('region', { name: '混音分析与 A/B' });
  await expect(panel).toBeVisible({ timeout: 45_000 });
  await expect(panel.getByRole('columnheader', { name: 'A · 原混音' })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'B · 建议混音' })).toBeVisible();
  const metrics = panel.getByRole('table').first();
  const peak = metrics.getByRole('row', { name: /样本峰值/ }).getByRole('cell');
  await expect(peak).toHaveCount(2);
  await expect(peak.nth(0)).toHaveText(/-?\d+\.\d+ dBFS/);
  await expect(peak.nth(1)).toHaveText(/-?\d+\.\d+ dBFS/);
  const [peakA, peakB] = await peak.allTextContents();
  expect(peakB).not.toEqual(peakA);
  await expect(metrics.getByRole('rowheader', { name: '综合响度估计' })).toBeVisible();
  await expect(panel.getByText('建议的参数变动')).toBeVisible();

  const beforeButton = panel.getByRole('button', { name: '试听 A · 原混音' });
  const afterButton = panel.getByRole('button', { name: '试听 B · 建议混音' });
  const pause = page.getByRole('button', { name: '暂停', exact: true });
  await afterButton.click();
  await expect(afterButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pause).toBeVisible();
  await beforeButton.click();
  await expect(beforeButton).toHaveAttribute('aria-pressed', 'true');
  await expect(afterButton).toHaveAttribute('aria-pressed', 'false');
  await expect(pause).toBeVisible();
  await page.getByRole('button', { name: '停止', exact: true }).click();
  const auditioned = await diskProject(page, id);
  expect(writes).toBe(0);
  expect(auditioned).toEqual(before);

  const waitWrite = () => page.waitForResponse(response => response.ok() && projectWrite(response.request(), id));
  const apply = panel.getByRole('button', { name: '应用建议混音' });
  await expect(apply).toBeEnabled();
  const applying = waitWrite();
  await apply.click();
  const applied = await (await applying).json() as ProjectSnapshot;
  expect(applied.revision).toBe(before.revision + 1);
  expect(applied.project.masterVolume).toBeGreaterThan(before.project.masterVolume);
  expect(applied.project.tracks[1]).toEqual(before.project.tracks[1]);
  expect(applied.project.tracks[0].notes).toEqual(before.project.tracks[0].notes);
  await expect(panel.getByText('工程已变化，需重新分析')).toBeVisible();
  await expect(apply).toBeDisabled();

  const undo = page.getByRole('button', { name: '撤销', exact: true });
  await expect(undo).toBeEnabled();
  const undoing = waitWrite();
  await undo.click();
  const undone = await (await undoing).json() as ProjectSnapshot;
  expect(undone.revision).toBe(before.revision + 2);
  expect(projectContent(undone.project)).toEqual(projectContent(before.project));
  expect(await diskProject(page, id)).toEqual(undone);
  expect(writes).toBe(2);
  expect(pageErrors).toEqual([]);
  await info.attach('studio21-mix-ab.json', {
    body: JSON.stringify({ peakA, peakB, baseRevision: before.revision, appliedRevision: applied.revision, undoRevision: undone.revision }, null, 2),
    contentType: 'application/json',
  });
});
