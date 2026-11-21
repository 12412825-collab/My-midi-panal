import Dexie, { type Table } from 'dexie';
import { decodeProject, encodeProject, pathId, validateProject } from '../../scripts/project-codec.mjs';
import type { Project } from './model';

export { decodeProject, encodeProject };

export type StudioExportKind = 'midi' | 'wav' | 'project' | 'stem' | 'ai';
export type StudioExportResult = { file: string; path: string };
export type ProjectOperation = 'save' | 'migration' | 'apply' | 'restore' | 'undo';

export interface ProjectSnapshot {
  revision: number;
  baseRevision: number;
  project: Project;
  operation: ProjectOperation;
  createdAt: number;
  restoredFrom?: number;
}

export interface ProjectRevision {
  revision: number;
  baseRevision: number;
  operation: ProjectOperation;
  createdAt: number;
  restoredFrom?: number;
  projectName: string;
  trackCount: number;
  noteCount: number;
}

export class StudioRequestError extends Error {
  constructor(message: string, readonly status: number, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'StudioRequestError';
  }
}

const revisions = new Map<string, number>();
const api = '/api/studio';

function adoption(snapshot: ProjectSnapshot): Project {
  revisions.set(snapshot.project.id, snapshot.revision);
  return snapshot.project;
}

export function knownProjectRevision(id: string): number {
  return revisions.get(id) ?? 0;
}

export function acceptProjectSnapshot(snapshot: ProjectSnapshot): Project {
  const known = knownProjectRevision(snapshot.project.id);
  if (snapshot.revision < known) throw new Error('窗口里已经打开了更新的修订。');
  return adoption(snapshot);
}

function endpoint(id: string): string {
  return '/projects/' + encodeURIComponent(pathId(id));
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(api + path, { cache: 'no-store', ...init });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new StudioRequestError('本地磁盘服务不可用。请用工作室的启动脚本重新打开。', 503);
  }
  if (!response.ok) {
    const body = await response.json() as { error?: string; details?: Record<string, unknown> };
    throw new StudioRequestError(body.error ?? '本地工程请求失败', response.status, body.details);
  }
  return response.json() as Promise<T>;
}

function send<T>(path: string, value: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(value),
  });
}

export async function saveProject(project: Project): Promise<void> {
  const snapshot = await send<ProjectSnapshot>(endpoint(project.id), { baseRevision: revisions.get(project.id) ?? 0, project });
  adoption(snapshot);
}

export async function listProjects(): Promise<Project[]> {
  const items = await request<ProjectSnapshot[]>('/projects');
  // Listing is not a reload of an already open draft.
  for (const snapshot of items) {
    const { id } = snapshot.project;
    if (!revisions.has(id)) revisions.set(id, snapshot.revision);
  }
  return items.map((item) => item.project);
}

export async function getProjectSnapshot(id: string): Promise<ProjectSnapshot | undefined> {
  try {
    return await request<ProjectSnapshot>(endpoint(id));
  } catch (error) {
    if (error instanceof StudioRequestError && error.status === 404) return undefined;
    throw error;
  }
}

export async function getProjectRevision(id: string): Promise<number | undefined> {
  try {
    return (await request<{ revision: number }>(endpoint(id) + '/revision')).revision;
  } catch (error) {
    if (error instanceof StudioRequestError && error.status === 404) return undefined;
    throw error;
  }
}

export async function loadProject(id: string): Promise<Project | undefined> {
  const snapshot = await getProjectSnapshot(id);
  return snapshot && adoption(snapshot);
}

export async function getActiveProject(): Promise<Project | undefined> {
  const snapshot = await request<ProjectSnapshot | null>('/active');
  return snapshot ? adoption(snapshot) : undefined;
}

export async function setActiveProject(id: string): Promise<void> {
  await send('/active', { id: pathId(id) });
}

export function getProjectHistory(id: string): Promise<ProjectRevision[]> {
  return request<ProjectRevision[]>(endpoint(id) + '/history');
}

export async function restoreProjectRevision(id: string, revision: number): Promise<Project> {
  return adoption(await requestProjectRestore(id, revision));
}

export async function requestProjectRestore(id: string, revision: number): Promise<ProjectSnapshot> {
  const baseRevision = revisions.get(id);
  if (!baseRevision) throw new Error('请先打开工程再恢复历史版本');
  return send<ProjectSnapshot>(endpoint(id) + '/restore', { baseRevision, revision });
}

export async function saveStudioExport(name: string, kind: StudioExportKind, data: string | Blob | Uint8Array): Promise<StudioExportResult> {
  const fields = new URLSearchParams({ name, kind });
  return request<StudioExportResult>('/exports?' + fields, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: data instanceof Uint8Array ? Uint8Array.from(data) : data,
  });
}

class LegacyProjectDatabase extends Dexie {
  projects!: Table<Project, string>;

  constructor() {
    super('midi-sketch-studio');
    this.version(1).stores({ projects: '&id,updatedAt', settings: '&key' });
  }
}

export async function listLegacyBrowserProjects(): Promise<Project[]> {
  const legacy = new LegacyProjectDatabase();
  try {
    return await legacy.projects.orderBy('updatedAt').reverse().toArray();
  } finally {
    legacy.close();
  }
}

export async function importLegacyBrowserProject(id: string): Promise<Project> {
  const legacy = new LegacyProjectDatabase();
  let original: Project | undefined;
  try {
    original = await legacy.projects.get(id);
  } finally {
    legacy.close();
  }
  if (!original) throw new Error('旧版浏览器工程不存在');
  const project = validateProject(original);
  if (await getProjectSnapshot(project.id)) project.id = crypto.randomUUID();
  return adoption(await send<ProjectSnapshot>(endpoint(project.id), { baseRevision: 0, project, migration: true }));
}
