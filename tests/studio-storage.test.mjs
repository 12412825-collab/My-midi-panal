import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { encodeProject } from '../scripts/project-codec.mjs';
import { createStorageHandler, createStudioRepository } from '../scripts/storage.mjs';
import { previewStudioPatch, runStudioControl } from '../scripts/studio-control.mjs';

async function fixture(context) {
  const temp = await realpath(process.env.MUSIC_STUDIO_TEST_ROOT || tmpdir());
  const root = await mkdtemp(path.join(temp, 'music-studio-storage-test-'));
  context.after(async () => {
    const local = path.relative(temp, await realpath(root));
    if (local.startsWith('music-studio-storage-test-') && !local.includes(path.sep)) await rm(root, { recursive: true, force: true });
  });
  const config = { root, projects: path.join(root, 'projects'), exports: path.join(root, 'exports'), origin: 'http://127.0.0.1:17626' };
  return { config, repo: createStudioRepository(config) };
}

function project(id = 'one') {
  const track = {
    id: 'keys', name: '合成电钢琴', instrument: 'electric', color: '#A7DB9A',
    volume: 0.7, pan: 0, reverb: 0.15, muted: false, solo: false, locked: false,
    preset: 'warm-ep', role: 'harmony', effects: { tone: 0.35, dynamics: 0.58 },
    notes: [{ id: 'n1', pitch: 64, start: 100, duration: 240, velocity: 82 }],
  };
  return {
    version: 1, id, name: '本地测试工程', bpm: 106, updatedAt: 1, masterVolume: 0.8,
    loop: { enabled: false, start: 0, end: 480 * 4 }, tracks: [track],
  };
}

function localCall(handler, method, url, origin, body) {
  const raw = Buffer.from(body !== undefined ? JSON.stringify(body) : '');
  const request = Readable.from([raw]);
  Object.assign(request, { url, method, headers: { origin, 'content-type': 'application/json' } });
  let status;
  let payload;
  const response = {
    writeHead(code) { status = code; },
    end(text) { payload = JSON.parse(text); },
  };
  return handler(request, response).then(() => ({ status, payload }));
}

test('disk save, restart, lookup and append-only restore', async (context) => {
  const { config, repo } = await fixture(context);
  assert.deepEqual(await repo.list(), []);
  const first = await repo.save('one', 0, project());
  await repo.save('two', 0, project('two'));
  await repo.setActive('one');
  const reopened = createStudioRepository(config);
  assert.deepEqual(await reopened.getActive(), first);
  await reopened.save('one', 1, { ...first.project, bpm: 112 });
  const restored = await reopened.restore('one', 2, 1);
  assert.equal(restored.revision, 3);
  assert.equal(restored.project.bpm, 106);
  assert.deepEqual((await reopened.history('one')).map(({ revision, operation }) => [revision, operation]), [[3, 'restore'], [2, 'save'], [1, 'save']]);
  assert.equal((await reopened.get('two')).revision, 1);
  const old = JSON.parse(await readFile(path.join(config.projects, 'my-songs', 'one', 'revisions', '000000000001.json'), 'utf8'));
  assert.deepEqual(old, first);
});

test('retains director state on disk and rejects invalid spec before publication', async (context) => {
  const { repo } = await fixture(context);
  const value = project();
  value.director = {
    version: 1,
    prompt: '暖色和声',
    seed: 32,
    variant: 1,
    generatedTrackIds: ['keys'],
    spec: {
      version: 1, recipeId: 'lofi', genre: 'Lo-fi', subgenres: [], moods: ['warm'],
      energy: 0.4, bpm: 106, tempoRange: [95, 115], meter: '4/4', key: 'C', mode: 'major', chords: ['Cmaj7'],
      groove: 'lofi', swing: 0.1, humanize: 0.25, bassMode: 'sparse', harmonyPattern: 'comping',
      density: 0.4, bars: 4, arrangement: 'solo',
      sections: [{ name: '主段', startBar: 0, endBar: 4, intensity: 0.33, roles: ['harmony'] }],
      parts: [{
        role: 'harmony', name: '电钢琴', preset: 'warm-ep', weight: 100,
        mix: { gainDb: -12, pan: 0, reverb: 0.15, effects: { warmth: 0.4 } },
      }],
      referenceAesthetic: '柔和键盘',
      constraints: { preserveUserMelody: true, lockedTrackIds: [] },
      provenance: { explicit: [], inferred: [], warnings: [] },
    },
  };
  await repo.save('one', 0, value);
  assert.deepEqual((await repo.get('one')).project.director, value.director);
  value.director.spec.tempoRange = [107, 115];
  await assert.rejects(() => repo.save('one', 1, value), /tempoRange/);
  assert.equal((await repo.get('one')).revision, 1);
});

test('exclusive revision publication rejects concurrent write from independent repo', async (context) => {
  const { config, repo } = await fixture(context);
  const first = await repo.save('one', 0, project());
  const concurrent = createStudioRepository(config);
  const results = await Promise.allSettled([
    repo.save('one', 1, { ...first.project, bpm: 111 }),
    concurrent.save('one', 1, { ...first.project, bpm: 112 }),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.status, 409);
  assert.equal((await concurrent.get('one')).revision, 2);
  await assert.rejects(() => repo.save('one', 1, first.project), /更新/);
});

test('workbench may unlock alone while command and same-change cannot edit locked track', async (context) => {
  const { repo } = await fixture(context);
  const before = project();
  before.tracks[0].locked = true;
  const first = await repo.save('one', 0, before);
  const lockedPatch = { projectId: 'one', baseRevision: 1, edits: [{ op: 'note.set', trackId: 'keys', noteId: 'n1', set: { pitch: 68 } }] };
  assert.throws(() => previewStudioPatch(first, 'one', lockedPatch), /已锁定/);
  const candidate = structuredClone(first.project);
  candidate.tracks[0].notes[0].pitch = 70;
  candidate.tracks[0].locked = false;
  await assert.rejects(() => repo.save('one', 1, candidate, { allowUnlock: true }), /已锁定/);
  candidate.tracks[0].notes[0].pitch = 64;
  assert.equal((await repo.save('one', 1, candidate, { allowUnlock: true })).project.tracks[0].locked, false);
});

test('commands list, inspect, preview gain and space, guard stale or wrong ID, and append undo', async (context) => {
  const { config, repo } = await fixture(context);
  await repo.save('one', 0, project());
  await repo.save('two', 0, project('two'));
  assert.equal((await runStudioControl(repo, ['list'])).length, 2);
  assert.equal((await runStudioControl(repo, ['inspect', 'one'])).revision, 1);
  const file = path.join(config.root, 'edit.json');
  const patch = { projectId: 'one', baseRevision: 1, edits: [{ op: 'track.set', trackId: 'keys', set: { volume: 0.64, reverb: 0.24 } }] };
  await writeFile(file, JSON.stringify(patch));
  const preview = await runStudioControl(repo, ['preview', 'one', file]);
  assert.deepEqual(preview.changes.tracks[0].changes.reverb, { from: 0.15, to: 0.24 });
  assert.equal((await runStudioControl(repo, ['history', 'one'])).length, 1);
  await assert.rejects(() => runStudioControl(repo, ['apply', 'two', file, '--base', '1']), /工程标识/);
  await assert.rejects(() => runStudioControl(repo, ['apply', 'one', file]), /--base/);
  const applied = await runStudioControl(repo, ['apply', 'one', file, '--base', '1']);
  assert.equal(applied.revision, 2);
  assert.equal((await repo.get('one')).project.tracks[0].volume, 0.64);
  assert.equal((await repo.get('two')).project.tracks[0].volume, 0.7);
  await assert.rejects(() => runStudioControl(repo, ['apply', 'one', file, '--base', '1']), /旧版本/);
  const undo = await runStudioControl(repo, ['undo', 'one', '--base', '2']);
  assert.equal(undo.revision, 3);
  assert.equal(undo.project.tracks[0].reverb, 0.15);
});

test('import needs new explicit ID; rejects traversal and Windows devices', async (context) => {
  const { config, repo } = await fixture(context);
  const file = path.join(config.root, 'studio.msketch');
  const source = project('old-song');
  source.tracks[0].locked = true;
  await writeFile(file, encodeProject(source));
  await assert.rejects(() => runStudioControl(repo, ['import', 'copy', file]), /--base 0/);
  const imported = await runStudioControl(repo, ['import', 'copy', file, '--base', '0']);
  assert.equal(imported.sourceProjectId, 'old-song');
  assert.equal((await repo.get('copy')).project.tracks[0].locked, true);
  await assert.rejects(() => runStudioControl(repo, ['import', 'copy', file, '--base', '0']), /更新/);
  await assert.rejects(() => repo.get('../outside'), /标识/);
  await assert.rejects(() => repo.get('NUL'), /标识/);
  const midi = Buffer.from('MThd0000000000');
  await assert.rejects(() => repo.exportFile('../escape.mid', 'midi', midi), /文件名/);
});

test('rejects junction redirection for exports', async (context) => {
  const { config, repo } = await fixture(context);
  await mkdir(config.exports);
  const redirect = path.join(config.root, 'elsewhere');
  await mkdir(redirect);
  try {
    await symlink(redirect, path.join(config.exports, 'midi'), 'junction');
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    context.skip('This execution sandbox cannot create junctions.');
    return;
  }
  await assert.rejects(() => repo.exportFile('safe-local', 'midi', Buffer.from('MThd0000000000')), /重定向/);
});

test('HTTP writes require the workbench origin and guard the requested project scope', async (context) => {
  const { config } = await fixture(context);
  const handler = createStorageHandler(config);
  const route = '/api/studio/projects/one';
  const body = { project: project(), baseRevision: 0 };
  assert.equal((await localCall(handler, 'POST', route, undefined, body)).status, 403);
  assert.equal((await localCall(handler, 'POST', route, 'https://external.invalid', body)).status, 403);
  assert.equal((await localCall(handler, 'GET', route, undefined)).status, 404);
  assert.equal((await localCall(handler, 'POST', '/api/studio/projects/two', config.origin, body)).status, 400);
  const saved = await localCall(handler, 'POST', route, config.origin, body);
  assert.equal(saved.status, 201);
  assert.equal(saved.payload.revision, 1);
  assert.equal((await localCall(handler, 'POST', route, config.origin, body)).status, 409);
  assert.equal((await localCall(handler, 'DELETE', route, config.origin)).status, 405);
});

test('local exports retain the original when names collide', async (context) => {
  const { config, repo } = await fixture(context);
  const midi = Buffer.from('MThd0000000000');
  const first = await repo.exportFile('session.mid', 'midi', midi);
  const second = await repo.exportFile('session.mid', 'midi', midi);
  assert.equal(first.path, path.join(config.exports, 'midi', 'session.mid'));
  assert.equal(second.path, path.join(config.exports, 'midi', 'session (2).mid'));
  assert.deepEqual(await readFile(first.path), midi);
  await assert.rejects(() => repo.exportFile('wrong', 'wav', midi), /WAV/);
});
