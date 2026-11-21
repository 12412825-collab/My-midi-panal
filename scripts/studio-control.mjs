import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { decodeProject, pathId, validateProject } from './project-codec.mjs';
import { checkLockedTracks, createStudioRepository, StudioStorageError } from './storage.mjs';
import { studioBuildPath } from './paths.mjs';

const projectFields = new Set(['name', 'bpm', 'masterVolume', 'loop', 'director']);
const trackFields = new Set(['name', 'instrument', 'color', 'volume', 'pan', 'reverb', 'muted', 'solo', 'role', 'preset', 'effects']);
const visibleTrackFields = new Set([...trackFields, 'locked']);
const noteFields = new Set(['pitch', 'start', 'duration', 'velocity']);
const maxPatchBytes = 4 * 1024 * 1024;

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' 必须是对象');
  return value;
}

function fields(value, allowed, label) {
  const result = record(value, label);
  for (const key of Object.keys(result)) {
    if (!allowed.has(key)) throw new Error(label + ' 不支持修改 ' + key);
  }
  return result;
}

function findTrack(project, id) {
  const result = project.tracks.find((track) => track.id === id);
  if (!result) throw new Error('音轨不存在：' + id);
  if (result.locked) throw new Error('已锁定音轨，无法修改：' + result.name);
  return result;
}

function applyEdit(project, edit) {
  switch (edit.op) {
    case 'project.set':
      Object.assign(project, fields(edit.set, projectFields, '工程属性'));
      break;
    case 'track.add': {
      const track = record(edit.track, '新增音轨');
      if (track.locked !== undefined) throw new Error('只能在工作台中设置音轨锁定');
      project.tracks.push(track);
      break;
    }
    case 'track.set':
      Object.assign(findTrack(project, edit.trackId), fields(edit.set, trackFields, '音轨属性'));
      break;
    case 'track.lock':
      findTrack(project, edit.trackId).locked = true;
      break;
    case 'note.add':
      findTrack(project, edit.trackId).notes.push(record(edit.note, '新增音符'));
      break;
    case 'note.set': {
      const track = findTrack(project, edit.trackId);
      const target = track.notes.find((item) => item.id === edit.noteId);
      if (!target) throw new Error('音符不存在：' + edit.noteId);
      Object.assign(target, fields(edit.set, noteFields, '音符属性'));
      break;
    }
    case 'notes.replace':
      if (!Array.isArray(edit.notes)) throw new Error('替换音符必须为数组');
      findTrack(project, edit.trackId).notes = edit.notes;
      break;
    default:
      throw new Error('不支持的修改操作：' + (edit.op ?? '缺少操作类型'));
  }
}

function changedFields(before, after, keys) {
  return Object.fromEntries(Array.from(keys)
    .filter((key) => !isDeepStrictEqual(before[key], after[key]))
    .map((key) => [key, { from: before[key] ?? null, to: after[key] ?? null }]));
}

function changesBetween(before, after) {
  const previous = new Map(before.tracks.map((track) => [track.id, track]));
  const tracks = [];
  for (const track of after.tracks) {
    const original = previous.get(track.id);
    if (!original) {
      tracks.push({ trackId: track.id, name: track.name, added: true, noteCount: track.notes.length });
      continue;
    }
    const changes = changedFields(original, track, visibleTrackFields);
    const beforeNotes = new Map(original.notes.map((note) => [note.id, note]));
    const afterNotes = new Map(track.notes.map((note) => [note.id, note]));
    const changedNotes = [];
    for (const [id, note] of afterNotes) {
      const originalNote = beforeNotes.get(id);
      if (!originalNote) changedNotes.push({ id, added: note });
      else {
        const fields = changedFields(originalNote, note, noteFields);
        if (Object.keys(fields).length) changedNotes.push({ id, changes: fields });
      }
    }
    for (const [id, note] of beforeNotes) {
      if (!afterNotes.has(id)) changedNotes.push({ id, removed: note });
    }
    if (Object.keys(changes).length || changedNotes.length) {
      tracks.push({ trackId: track.id, name: track.name, changes, notes: changedNotes });
    }
  }
  return { project: changedFields(before, after, projectFields), tracks };
}

function exactRevision(value) {
  const revision = Number(value);
  if (!/^[1-9]\d{0,11}$/.test(String(value)) || !Number.isSafeInteger(revision)) {
    throw new Error('需要有效的 --base 修订号');
  }
  return revision;
}

export function previewStudioPatch(snapshot, id, patch) {
  pathId(id);
  record(patch, '补丁');
  if (patch.projectId !== id || snapshot.project.id !== id) throw new Error('补丁的工程标识与所选工程不一致');
  const baseRevision = exactRevision(patch.baseRevision);
  if (typeof patch.baseRevision !== 'number' || baseRevision !== snapshot.revision) {
    throw new StudioStorageError(409, '补丁基于旧版本。当前为修订 ' + snapshot.revision);
  }
  if (!Array.isArray(patch.edits) || patch.edits.length < 1 || patch.edits.length > 100) throw new Error('补丁需包含 1 至 100 个操作');
  const candidate = structuredClone(snapshot.project);
  for (const edit of patch.edits) applyEdit(candidate, record(edit, '修改操作'));
  const project = validateProject(candidate);
  checkLockedTracks(snapshot.project, project);
  const changes = changesBetween(snapshot.project, project);
  if (!Object.keys(changes.project).length && !changes.tracks.length) throw new Error('补丁没有实际变化');
  return { projectId: id, baseRevision, changes, project };
}

export function buildArrangementPatch(snapshot, candidate) {
  const before = snapshot.project;
  if (candidate.id !== before.id) throw new Error('编曲预览的工程标识不匹配');
  checkLockedTracks(before, candidate);
  const edits = [];
  const globalChanges = changedFields(before, candidate, projectFields);
  if (Object.keys(globalChanges).length) {
    edits.push({ op: 'project.set', set: Object.fromEntries(Object.keys(globalChanges).map(key => [key, candidate[key]])) });
  }
  const originals = new Map(before.tracks.map(track => [track.id, track]));
  for (const next of candidate.tracks) {
    const prior = originals.get(next.id);
    if (!prior) {
      const copy = { ...next };
      delete copy.locked;
      edits.push({ op: 'track.add', track: copy });
      if (next.locked) edits.push({ op: 'track.lock', trackId: next.id });
      continue;
    }
    if (prior.locked) continue;
    const fields = changedFields(prior, next, trackFields);
    if (Object.keys(fields).length) {
      edits.push({ op: 'track.set', trackId: next.id, set: Object.fromEntries(Object.keys(fields).map(key => [key, next[key]])) });
    }
    if (!isDeepStrictEqual(prior.notes, next.notes)) edits.push({ op: 'notes.replace', trackId: next.id, notes: next.notes });
    if (next.locked) edits.push({ op: 'track.lock', trackId: next.id });
  }
  return { projectId: before.id, baseRevision: snapshot.revision, edits };
}

function touchesOriginal(snapshot, changes) {
  const generated = new Set(snapshot.project.director?.generatedTrackIds ?? []);
  return changes.tracks.some(track => track.notes?.some(note => {
    const existing = note.removed ?? (note.changes ? { id: note.id } : null);
    return existing && (!generated.has(track.trackId) || !existing.id.startsWith(track.trackId + ':b'));
  }));
}

async function readPatch(file) {
  const contents = await readFile(file);
  if (contents.length > maxPatchBytes) throw new Error('补丁文件过大');
  try {
    return JSON.parse(contents.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('补丁文件不是有效 JSON');
  }
}

function scopedArguments(args, accepted) {
  const positional = [];
  const flags = new Map();
  for (let index = 0; index < args.length; index++) {
    const part = args[index];
    if (!part.startsWith('--')) {
      positional.push(part);
      continue;
    }
    if (!accepted.includes(part) || flags.has(part) || !args[index + 1] || args[index + 1].startsWith('--')) {
      throw new Error('无效参数 ' + part);
    }
    flags.set(part, args[++index]);
  }
  return { positional, flags };
}

export async function runStudioControl(repository, args) {
  const [command, ...rest] = args;
  if (command === 'list' && !rest.length) {
    const items = await repository.list();
    return items.map(({ revision, project }) => ({
      projectId: project.id, name: project.name, revision, updatedAt: project.updatedAt,
      tracks: project.tracks.length,
    }));
  }
  if (command === 'styles' && !rest.length) {
    const { styleRecipes } = await import(pathToFileURL(path.join(studioBuildPath(), 'bridge', 'director.mjs')).href);
    return styleRecipes.map(recipe => ({ id: recipe.id, name: recipe.label }));
  }
  if (!['inspect', 'preview', 'apply', 'history', 'undo', 'import', 'plan-style'].includes(command)) {
    throw new Error('可用命令：list、inspect、preview、apply、history、undo、import、styles、plan-style');
  }
  const accepted = command === 'undo' ? ['--base', '--to'] : command === 'apply' ? ['--base', '--allow-replace']
    : command === 'import' ? ['--base'] : command === 'plan-style' ? ['--prompt', '--recipe', '--seed', '--role', '--from', '--to', '--lead'] : [];
  const { positional, flags } = scopedArguments(rest, accepted);
  const acceptsFile = command === 'apply' || command === 'preview' || command === 'import';
  if (positional.length !== (acceptsFile ? 2 : 1)) throw new Error('需要明确的工程标识' + (acceptsFile ? '和补丁 JSON 文件' : ''));
  const [id, file] = positional;
  pathId(id);
  if (command === 'import') {
    if (flags.get('--base') !== '0') throw new Error('导入仅支持显式的新工程和 --base 0');
    const contents = await readFile(file);
    if (contents.length > 16 * 1024 * 1024) throw new Error('工程文件过大');
    const source = decodeProject(contents.toString('utf8'));
    const saved = await repository.save(id, 0, { ...source, id }, { operation: 'migration' });
    return { projectId: id, sourceProjectId: source.id, revision: saved.revision, name: saved.project.name };
  }
  if (command === 'history') return repository.history(id);
  const snapshot = await repository.get(id);
  if (!snapshot) throw new Error('工程不存在：' + id);
  if (command === 'inspect') return snapshot;
  if (command === 'plan-style') {
    const { parseStyle, applyStyle } = await import(pathToFileURL(path.join(studioBuildPath(), 'bridge', 'director.mjs')).href);
    const prompt = flags.get('--prompt') || '';
    const recipe = flags.get('--recipe');
    if (!prompt && !recipe) throw new Error('请提供 --prompt 或 --recipe');
    const spec = parseStyle(prompt, recipe);
    const from = flags.get('--from');
    const to = flags.get('--to');
    if (Boolean(from) !== Boolean(to)) throw new Error('局部编曲同时需要 --from 和 --to');
    const candidate = applyStyle(snapshot.project, spec, {
      prompt,
      preserveMix: true,
      ...(flags.has('--seed') ? { seed: Number(flags.get('--seed')) } : {}),
      ...(flags.has('--role') ? { role: flags.get('--role') } : {}),
      ...(flags.has('--lead') ? { leadTrackId: flags.get('--lead') } : {}),
      ...(from && to ? { range: { startBar: Number(from) - 1, endBar: Number(to) } } : {}),
    });
    const patch = buildArrangementPatch(snapshot, candidate);
    previewStudioPatch(snapshot, id, patch);
    return patch;
  }
  if (command === 'undo') {
    const baseRevision = exactRevision(flags.get('--base'));
    if (snapshot.revision !== baseRevision) throw new Error('修订已更新，先重新 inspect');
    const target = flags.has('--to') ? exactRevision(flags.get('--to')) : baseRevision - 1;
    if (target < 1) throw new Error('首个版本没有可撤销的历史');
    return repository.restore(id, baseRevision, target, 'undo');
  }
  const preview = previewStudioPatch(snapshot, id, await readPatch(file));
  if (command === 'preview') return { projectId: id, baseRevision: preview.baseRevision, changes: preview.changes };
  const baseRevision = exactRevision(flags.get('--base'));
  if (baseRevision !== preview.baseRevision) throw new Error('--base 必须与补丁基础修订一致');
  if (touchesOriginal(snapshot, preview.changes) && flags.get('--allow-replace') !== 'yes') {
    throw new Error('补丁将改写原始音符。检查预览并明确批准后，才可使用 --allow-replace yes。');
  }
  const applied = await repository.save(id, baseRevision, preview.project, { operation: 'apply' });
  return { projectId: id, revision: applied.revision, baseRevision, changes: preview.changes };
}

async function main() {
  const { studioPaths } = await import('./paths.mjs');
  const appRoot = fileURLToPath(new URL('../', import.meta.url));
  const repository = createStudioRepository(studioPaths(appRoot));
  const output = await runStudioControl(repository, process.argv.slice(2));
  console.log(JSON.stringify(output, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error('Studio Control: ' + error.message);
    process.exitCode = 1;
  });
}
