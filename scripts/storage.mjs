import { randomUUID } from 'node:crypto';
import { lstat, link, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { decodeProject, isWindowsDevice, pathId, validateProject } from './project-codec.mjs';

const revisionFile = /^(\d{12})\.json$/;
const operationNames = new Set(['save', 'migration', 'apply', 'restore', 'undo']);
const jsonLimit = 16 * 1024 * 1024;
const exportLimit = 256 * 1024 * 1024;
const exportKinds = new Map([
  ['midi', { directory: 'midi', extension: '.mid' }],
  ['wav', { directory: 'wav', extension: '.wav' }],
  ['project', { directory: 'projects', extension: '.msketch' }],
  ['stem', { directory: 'stems', extension: '.wav' }],
  ['ai', { directory: 'ai-packages', extension: '.zip' }],
]);

export class StudioStorageError extends Error {
  constructor(status, message, details = undefined) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const badRequest = (message) => new StudioStorageError(400, message);

function revisionNumber(value, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > 999_999_999_999) {
    throw badRequest('工程修订号无效');
  }
  return value;
}

function fileName(revision) {
  return String(revisionNumber(revision)).padStart(12, '0') + '.json';
}

async function statIfPresent(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function checkedDirectory(directory, create) {
  if (create) {
    try {
      await mkdir(directory);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const info = await statIfPresent(directory);
  if (!info) return undefined;
  if (!info.isDirectory() || info.isSymbolicLink()) throw new StudioStorageError(409, '工程目录含非普通目录或重定向');
  return directory;
}

async function checkedFile(file) {
  const info = await statIfPresent(file);
  if (!info) return undefined;
  if (!info.isFile() || info.isSymbolicLink()) throw new StudioStorageError(409, '工程文件含非普通文件或重定向');
  return file;
}

function baseFolders(config, key) {
  const root = path.resolve(config.data ?? config.root);
  const directory = path.resolve(config[key]);
  const relative = path.relative(root, directory);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Invalid storage directory: ' + key);
  }
  return [root, ...relative.split(path.sep)];
}

async function managedDirectory(config, key, children, create) {
  const [root, ...folders] = baseFolders(config, key);
  let current = await checkedDirectory(root, create);
  for (const segment of [...folders, ...children]) {
    if (!current) return undefined;
    current = await checkedDirectory(path.join(current, segment), create);
  }
  return current;
}

async function writeAtomically(directory, filename, content, replace = false) {
  const target = path.join(directory, filename);
  const temp = path.join(directory, '.studio-write-' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Exclusive hard-link publication is the compare-and-swap across both server and CLI processes.
    if (replace) {
      await checkedFile(target);
      await rename(temp, target);
    } else {
      await link(temp, target);
    }
  } finally {
    try {
      await unlink(temp);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not remove studio staging file:', error.message);
    }
  }
  return target;
}

function guardedProject(value) {
  try {
    return validateProject(value);
  } catch (error) {
    throw badRequest(error.message);
  }
}

function checkedId(value) {
  try {
    return pathId(value);
  } catch (error) {
    throw badRequest(error.message);
  }
}

export function checkLockedTracks(previous, next, allowUnlock = false) {
  const tracks = new Map(next.tracks.map((track) => [track.id, track]));
  for (const item of previous.tracks) {
    if (!item.locked) continue;
    const candidate = tracks.get(item.id);
    if (!candidate || !isDeepStrictEqual({ ...candidate, locked: allowUnlock ? true : candidate.locked }, item)) {
      throw new StudioStorageError(409, '已锁定音轨，无法修改：' + item.name, { trackId: item.id });
    }
  }
}

function summary(snapshot) {
  return {
    revision: snapshot.revision,
    baseRevision: snapshot.baseRevision,
    operation: snapshot.operation,
    createdAt: snapshot.createdAt,
    restoredFrom: snapshot.restoredFrom,
    projectName: snapshot.project.name,
    trackCount: snapshot.project.tracks.length,
    noteCount: snapshot.project.tracks.reduce((total, track) => total + track.notes.length, 0),
  };
}

function exportStem(value, extension) {
  if (typeof value !== 'string' || !value.trim() || value.length > 240 || /[/\\\u0000-\u001f]/.test(value) ||
      /^[a-z]:/i.test(value.trim()) || value.trim() === '.' || value.trim() === '..') {
    throw badRequest('导出文件名无效');
  }
  let stem = value.trim();
  if (stem.toLowerCase().endsWith(extension)) stem = stem.slice(0, -extension.length);
  stem = stem.replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/g, '');
  stem = Array.from(stem).slice(0, 84).join('');
  if (!stem || stem === '.' || stem === '..') throw badRequest('导出文件名无效');
  return isWindowsDevice(stem) ? '_' + stem : stem;
}

function checkExportBytes(kind, buffer) {
  if (!buffer.length || buffer.length > exportLimit) throw badRequest('导出文件大小超出范围');
  if (kind === 'midi' && (buffer.length < 14 || buffer.toString('ascii', 0, 4) !== 'MThd')) throw badRequest('MIDI 文件无效');
  if ((kind === 'wav' || kind === 'stem') &&
      (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE')) {
    throw badRequest('WAV 文件无效');
  }
  if (kind === 'project') {
    if (buffer.length > jsonLimit) throw badRequest('工程文件过大');
    try {
      decodeProject(buffer.toString('utf8'));
    } catch (error) {
      throw badRequest(error.message);
    }
  }
  if (kind === 'ai' && (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50)) throw badRequest('AI 工作区须为 ZIP 文件');
}

export function createStudioRepository(config) {
  baseFolders(config, 'projects');
  baseFolders(config, 'exports');

  async function revisions(id, create = false) {
    return managedDirectory(config, 'projects', ['my-songs', checkedId(id), 'revisions'], create);
  }

  async function numbers(directory) {
    if (!directory) return [];
    const entries = await readdir(directory);
    return entries.flatMap((name) => {
      const match = revisionFile.exec(name);
      return match ? [Number(match[1])] : [];
    }).sort((a, b) => b - a);
  }

  async function snapshot(id, revision, directory) {
    const file = directory && await checkedFile(path.join(directory, fileName(revision)));
    if (!file) return undefined;
    const content = JSON.parse(await readFile(file, 'utf8'));
    const project = validateProject(content.project);
    if (project.id !== id || revision !== content.revision || content.baseRevision !== revision - 1 ||
        !operationNames.has(content.operation) || !Number.isSafeInteger(content.createdAt)) {
      throw new StudioStorageError(409, '工程修订记录无效');
    }
    return { ...content, project };
  }

  async function get(id) {
    const directory = await revisions(id);
    const [revision] = await numbers(directory);
    return revision ? snapshot(id, revision, directory) : undefined;
  }

  async function getRevision(id) {
    const directory = await revisions(id);
    if (!directory) return undefined;
    let head = 0;
    for (const name of await readdir(directory)) {
      const match = revisionFile.exec(name);
      if (match) head = Math.max(head, Number(match[1]));
    }
    return head || undefined;
  }

  async function list() {
    const catalog = await managedDirectory(config, 'projects', ['my-songs'], false);
    if (!catalog) return [];
    const entries = await readdir(catalog, { withFileTypes: true });
    const projects = [];
    for (const item of entries) {
      if (!item.isDirectory()) continue;
      try {
        pathId(item.name);
      } catch {
        continue;
      }
      const head = await get(item.name);
      if (head) projects.push(head);
    }
    return projects.sort((a, b) => b.createdAt - a.createdAt);
  }

  async function getActive() {
    const directory = await managedDirectory(config, 'projects', [], false);
    const setting = directory && await checkedFile(path.join(directory, 'active.json'));
    if (setting) {
      const { id } = JSON.parse(await readFile(setting, 'utf8'));
      if (id !== undefined) {
        const requested = await get(id);
        if (requested) return requested;
      }
    }
    return (await list())[0];
  }

  async function setActive(id) {
    if (!await get(id)) throw new StudioStorageError(404, '工程不存在');
    const directory = await managedDirectory(config, 'projects', [], true);
    await writeAtomically(directory, 'active.json', JSON.stringify({ id }), true);
  }

  async function save(id, baseRevision, value, options = {}) {
    checkedId(id);
    revisionNumber(baseRevision, true);
    const project = guardedProject(value);
    if (project.id !== id) throw badRequest('工程标识和请求路径不一致');
    const previous = await get(id);
    const latest = previous?.revision ?? 0;
    if (baseRevision !== latest) throw new StudioStorageError(409, '工程已被更新，请重新打开后再保存', { currentRevision: latest });
    if (previous) checkLockedTracks(previous.project, project, Boolean(options.allowUnlock));
    const now = Date.now();
    project.updatedAt = now;
    const revision = latest + 1;
    const operation = options.operation ?? 'save';
    if (!operationNames.has(operation)) throw badRequest('工程修订类型无效');
    const next = { revision, baseRevision, project, operation, createdAt: now };
    if (options.restoredFrom !== undefined) next.restoredFrom = revisionNumber(options.restoredFrom);
    const payload = JSON.stringify(next, null, 2) + '\n';
    if (Buffer.byteLength(payload) > jsonLimit) throw badRequest('工程超出本地保存大小上限');
    const directory = await revisions(id, true);
    try {
      await writeAtomically(directory, fileName(revision), payload);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      throw new StudioStorageError(409, '工程已被更新，请重新打开后再保存', { currentRevision: (await get(id))?.revision ?? 0 });
    }
    return next;
  }

  async function history(id) {
    const directory = await revisions(id);
    const all = await numbers(directory);
    if (!all.length) throw new StudioStorageError(404, '工程不存在');
    const results = [];
    for (const revision of all) results.push(summary(await snapshot(id, revision, directory)));
    return results;
  }

  async function restore(id, baseRevision, revision, operation = 'restore') {
    revisionNumber(baseRevision);
    revisionNumber(revision);
    if (revision >= baseRevision) throw badRequest('只能恢复早于当前基础修订的版本');
    const directory = await revisions(id);
    const earlier = await snapshot(id, revision, directory);
    if (!earlier) throw new StudioStorageError(404, '工程修订不存在');
    return save(id, baseRevision, earlier.project, { operation, restoredFrom: revision });
  }

  async function exportFile(name, kind, bytes) {
    const location = exportKinds.get(kind);
    if (!location) throw badRequest('导出格式无效');
    const stem = exportStem(name, location.extension);
    const buffer = Buffer.from(bytes);
    checkExportBytes(kind, buffer);
    const directory = await managedDirectory(config, 'exports', [location.directory], true);
    for (let attempt = 1; attempt <= 1000; attempt++) {
      const filename = stem + (attempt === 1 ? '' : ' (' + attempt + ')') + location.extension;
      try {
        return { file: filename, path: await writeAtomically(directory, filename, buffer) };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    throw new StudioStorageError(409, '同名导出文件过多，请换一个文件名');
  }

  return { get, getRevision, list, getActive, setActive, save, history, restore, exportFile };
}

async function rawBody(request, limit) {
  if (Number(request.headers['content-length']) > limit) throw new StudioStorageError(413, '请求文件过大');
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new StudioStorageError(413, '请求文件过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

async function requestJson(request) {
  if (!/^application\/json(?:[; ]|$)/i.test(request.headers['content-type'] ?? '')) throw badRequest('请求必须使用 JSON');
  try {
    const result = JSON.parse((await rawBody(request, jsonLimit)).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch (error) {
    if (error instanceof StudioStorageError) throw error;
    throw badRequest('请求 JSON 无法读取');
  }
}

function reply(response, data, status = 200) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

export function createStorageHandler(config) {
  const repository = createStudioRepository(config);
  const origin = config.origin ?? 'http://127.0.0.1:17626';
  return async (request, response) => {
    if (!request.url?.startsWith('/api/studio/')) return false;
    try {
      const url = new URL(request.url, origin);
      const method = request.method;
      if (method !== 'GET' && method !== 'POST') throw new StudioStorageError(405, '操作方法不受支持');
      if ((method === 'POST' || request.headers.origin !== undefined) && request.headers.origin !== origin) {
        throw new StudioStorageError(403, '仅允许本地工作台发起该请求');
      }
      const route = url.pathname;
      if (route === '/api/studio/projects' && method === 'GET') reply(response, await repository.list());
      else if (route === '/api/studio/active' && method === 'GET') reply(response, await repository.getActive() ?? null);
      else if (route === '/api/studio/active' && method === 'POST') {
        const { id } = await requestJson(request);
        await repository.setActive(id);
        reply(response, { ok: true });
      } else if (route === '/api/studio/exports' && method === 'POST') {
        const data = await rawBody(request, exportLimit);
        reply(response, await repository.exportFile(url.searchParams.get('name'), url.searchParams.get('kind'), data), 201);
      } else {
        const match = /^\/api\/studio\/projects\/([^/]+)(?:\/(revision|history|restore))?$/.exec(route);
        if (!match) throw new StudioStorageError(404, '接口不存在');
        let id;
        try { id = checkedId(decodeURIComponent(match[1])); }
        catch { throw badRequest('工程标识无效'); }
        const action = match[2];
        if (!action && method === 'GET') {
          const data = await repository.get(id);
          if (!data) throw new StudioStorageError(404, '工程不存在');
          reply(response, data);
        } else if (!action && method === 'POST') {
          const { project, baseRevision, migration } = await requestJson(request);
          if (migration === true && baseRevision !== 0) throw badRequest('浏览器工程只能迁移为新工程');
          reply(response, await repository.save(id, baseRevision, project, {
            allowUnlock: true, operation: migration === true ? 'migration' : 'save',
          }), baseRevision === 0 ? 201 : 200);
        } else if (action === 'revision' && method === 'GET') {
          const revision = await repository.getRevision(id);
          if (!revision) throw new StudioStorageError(404, '工程不存在');
          reply(response, { revision });
        } else if (action === 'history' && method === 'GET') reply(response, await repository.history(id));
        else if (action === 'restore' && method === 'POST') {
          const { baseRevision, revision } = await requestJson(request);
          reply(response, await repository.restore(id, baseRevision, revision));
        } else throw new StudioStorageError(405, '操作方法不受支持');
      }
    } catch (error) {
      const status = error instanceof StudioStorageError ? error.status : 500;
      if (status === 500) console.error('MIDI Sketch Studio storage:', error);
      if (!response.headersSent && !response.destroyed) {
        reply(response, {
          error: status === 500 ? '无法读取或写入本地工程目录，请检查磁盘和启动日志' : error.message,
          details: error.details,
        }, status);
      }
    }
    return true;
  };
}
