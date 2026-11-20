import Dexie, { type Table } from "dexie";
import { MAX_BPM, MAX_TICK, MIN_BPM, instruments, type Instrument, type Note, type Project, type Track } from "./model";

type Setting = { key: "activeProject"; value: string };

class ProjectDatabase extends Dexie {
  projects!: Table<Project, string>;
  settings!: Table<Setting, Setting["key"]>;

  constructor() {
    super("midi-sketch-studio");
    this.version(1).stores({ projects: "&id,updatedAt", settings: "&key" });
  }
}

const database = new ProjectDatabase();

export async function saveProject(project: Project): Promise<void> {
  await database.projects.put(project);
}

export async function listProjects(): Promise<Project[]> {
  return database.projects.orderBy("updatedAt").reverse().toArray();
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return database.projects.get(id);
}

export async function getActiveProject(): Promise<Project | undefined> {
  const active = await database.settings.get("activeProject");
  const project = active ? await loadProject(active.value) : undefined;
  return project ?? database.projects.orderBy("updatedAt").reverse().first();
}

export async function setActiveProject(id: string): Promise<void> {
  await database.settings.put({ key: "activeProject", value: id });
}

export function encodeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

function field(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(path + " 必须是对象");
  return value as Record<string, unknown>;
}

function name(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(path + " 缺少有效文字");
  return value;
}

function number(value: unknown, path: string, min: number, max: number, integer = false): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(path + " 超出有效范围");
  }
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") throw new Error(path + " 必须为真或假");
  return value;
}

function unique(value: unknown, path: string, used: Set<string>): string {
  const id = name(value, path);
  if (used.has(id)) throw new Error(path + " 的标识重复");
  used.add(id);
  return id;
}

function readNote(value: unknown, path: string, ids: Set<string>): Note {
  const data = field(value, path);
  const start = number(data.start, path + " 起点", 0, MAX_TICK - 1, true);
  return {
    id: unique(data.id, path, ids), start,
    pitch: number(data.pitch, path + " 音高", 0, 127, true),
    duration: number(data.duration, path + " 时长", 1, MAX_TICK - start, true),
    velocity: number(data.velocity, path + " 力度", 1, 127, true),
  };
}

function readTrack(value: unknown, path: string, ids: Set<string>, noteIds: Set<string>): Track {
  const data = field(value, path);
  const instrument = data.instrument;
  if (typeof instrument !== "string" || !(instruments as readonly string[]).includes(instrument)) throw new Error(path + " 的音色无法识别");
  const color = data.color;
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error(path + " 的颜色无效");
  if (!Array.isArray(data.notes)) throw new Error(path + " 缺少音符列表");
  return {
    id: unique(data.id, path, ids),
    name: name(data.name, path),
    instrument: instrument as Instrument, color,
    notes: data.notes.map((note, index) => readNote(note, path + " 音符 " + (index + 1), noteIds)),
    volume: number(data.volume, path + " 音量", 0, 1),
    pan: number(data.pan, path + " 声像", -1, 1),
    reverb: number(data.reverb, path + " 混响", 0, 1),
    muted: boolean(data.muted, path + " 静音"),
    solo: boolean(data.solo, path + " 独奏"),
  };
}

export function decodeProject(text: string): Project {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("无法读取工程文件。请选用 MIDI Sketch Studio 导出的 JSON 工程。");
  }
  const data = field(parsed, "工程");
  if (data.version !== 1) throw new Error("工程版本不受支持。当前可打开版本 1。");
  if (!Array.isArray(data.tracks) || !data.tracks.length) throw new Error("工程须包含至少一条轨道");
  const loop = field(data.loop, "循环设置");
  const start = number(loop.start, "循环起点", 0, MAX_TICK - 1, true);
  const trackIds = new Set<string>();
  const noteIds = new Set<string>();
  return {
    version: 1,
    id: name(data.id, "工程标识"),
    name: name(data.name, "工程名称"),
    updatedAt: number(data.updatedAt, "更新时间", 0, Number.MAX_SAFE_INTEGER, true),
    bpm: number(data.bpm, "工程 BPM", MIN_BPM, MAX_BPM),
    masterVolume: number(data.masterVolume, "主音量", 0, 1),
    loop: {
      enabled: boolean(loop.enabled, "循环开关"), start,
      end: number(loop.end, "循环终点", start + 1, MAX_TICK, true),
    },
    tracks: data.tracks.map((track, index) => readTrack(track, "轨道 " + (index + 1), trackIds, noteIds)),
  };
}
