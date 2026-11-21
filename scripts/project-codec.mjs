import { validateStyleSpec } from '../src/director/validation.mjs';

const maxTick = 0x0fffffff;
const maxNameLength = 240;
const instruments = new Set(['grand', 'electric', 'pad', 'soft', 'bass', 'lead', 'drums']);
const effects = ['tone', 'warmth', 'chorus', 'delay', 'drive', 'dynamics'];
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

export function pathId(value) {
  if (typeof value !== 'string' || !idPattern.test(value) || windowsDevice.test(value)) throw new Error('工程标识无效');
  return value;
}

export function isWindowsDevice(value) {
  return windowsDevice.test(value);
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' 必须是对象');
  return value;
}

function text(value, label, limit = maxNameLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error(label + ' 缺少有效文字');
  return value;
}

function number(value, label, min, max, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(label + ' 超出有效范围');
  }
  return value;
}

function boolean(value, label) {
  if (typeof value !== 'boolean') throw new Error(label + ' 必须为真或假');
  return value;
}

function unique(value, label, set) {
  const id = text(value, label, 128);
  if (set.has(id)) throw new Error(label + ' 的标识重复');
  set.add(id);
  return id;
}

function boundedJson(value, label, depth = 0, budget = { left: 4096 }) {
  if (depth > 8 || --budget.left < 0) throw new Error(label + ' 超出可保存范围');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.length > 4000) throw new Error(label + ' 文本过长');
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((item) => boundedJson(item, label, depth + 1, budget));
  const entries = Object.entries(object(value, label)).map(([key, item]) => {
    if (key.length > 100 || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error(label + ' 含无效属性');
    return [key, boundedJson(item, label, depth + 1, budget)];
  });
  return Object.fromEntries(entries);
}

function note(value, label, ids) {
  const data = object(value, label);
  const start = number(data.start, label + ' 起点', 0, maxTick - 1, true);
  return {
    id: unique(data.id, label, ids), start,
    pitch: number(data.pitch, label + ' 音高', 0, 127, true),
    duration: number(data.duration, label + ' 时长', 1, maxTick - start, true),
    velocity: number(data.velocity, label + ' 力度', 1, 127, true),
  };
}

function track(value, label, trackIds, noteIds) {
  const data = object(value, label);
  const { instrument, color } = data;
  if (!instruments.has(instrument)) throw new Error(label + ' 的音色无法识别');
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error(label + ' 的颜色无效');
  if (!Array.isArray(data.notes) || data.notes.length > 100_000) throw new Error(label + ' 的音符列表无效');
  const result = {
    id: unique(data.id, label, trackIds), name: text(data.name, label), instrument, color,
    notes: data.notes.map((item, index) => note(item, label + ' 音符 ' + (index + 1), noteIds)),
    volume: number(data.volume, label + ' 音量', 0, 1),
    pan: number(data.pan, label + ' 声像', -1, 1),
    reverb: number(data.reverb, label + ' 混响', 0, 1),
    muted: boolean(data.muted, label + ' 静音'),
    solo: boolean(data.solo, label + ' 独奏'),
  };
  if (data.locked !== undefined) result.locked = boolean(data.locked, label + ' 锁定');
  if (data.role !== undefined) result.role = text(data.role, label + ' 角色', 80);
  if (data.preset !== undefined) result.preset = text(data.preset, label + ' 音色预设', 100);
  if (data.effects !== undefined) {
    const settings = object(data.effects, label + ' 效果');
    result.effects = {};
    for (const key of Object.keys(settings)) {
      if (!effects.includes(key)) throw new Error(label + ' 的效果参数无法识别');
      if (settings[key] !== undefined) result.effects[key] = number(settings[key], label + ' 效果 ' + key, 0, 1);
    }
  }
  return result;
}

function readDirector(value, trackIds) {
  const data = object(value, '导演设置');
  if (data.version !== 1) throw new Error('导演设置版本不受支持');
  if (!Array.isArray(data.generatedTrackIds) || data.generatedTrackIds.length > trackIds.size) {
    throw new Error('导演生成轨道无效');
  }
  const ids = new Set();
  const generatedTrackIds = data.generatedTrackIds.map((id) => {
    id = unique(id, '导演生成轨道', ids);
    if (!trackIds.has(id)) throw new Error('导演生成轨道不在工程中');
    return id;
  });
  return {
    version: 1,
    prompt: typeof data.prompt === 'string' && !data.prompt.trim() ? '' : text(data.prompt, '导演提示', 4000),
    spec: validateStyleSpec(boundedJson(object(data.spec, '曲风参数'), '曲风参数')),
    seed: number(data.seed, '导演随机种子', 0, 0xffffffff, true),
    variant: number(data.variant, '导演变体', 0, 255, true),
    generatedTrackIds,
  };
}

export function validateProject(parsed) {
  const data = object(parsed, '工程');
  if (data.version !== 1) throw new Error('工程版本不受支持。当前可打开版本 1。');
  if (!Array.isArray(data.tracks) || data.tracks.length < 1 || data.tracks.length > 128) throw new Error('工程须包含 1 至 128 条轨道');
  const loop = object(data.loop, '循环设置');
  const start = number(loop.start, '循环起点', 0, maxTick - 1, true);
  const trackIds = new Set();
  const noteIds = new Set();
  const result = {
    version: 1,
    id: pathId(data.id),
    name: text(data.name, '工程名称'),
    updatedAt: number(data.updatedAt, '更新时间', 0, Number.MAX_SAFE_INTEGER, true),
    bpm: number(data.bpm, '工程 BPM', 20, 300),
    masterVolume: number(data.masterVolume, '主音量', 0, 1),
    loop: { enabled: boolean(loop.enabled, '循环开关'), start, end: number(loop.end, '循环终点', start + 1, maxTick, true) },
    tracks: data.tracks.map((item, index) => track(item, '轨道 ' + (index + 1), trackIds, noteIds)),
  };
  if (data.director !== undefined) result.director = readDirector(data.director, trackIds);
  return result;
}

export function decodeProject(value) {
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('无法读取工程文件。请选用 MIDI Sketch Studio 导出的 JSON 工程。');
  }
  return validateProject(parsed);
}

export function encodeProject(project) {
  return JSON.stringify(validateProject(project), null, 2);
}
