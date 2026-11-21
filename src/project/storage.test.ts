import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemo, createProject } from './model';
import {
  decodeProject, encodeProject, getProjectRevision, importLegacyBrowserProject,
  listLegacyBrowserProjects, listProjects, loadProject, saveProject, StudioRequestError,
} from './storage';

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => vi.unstubAllGlobals());

describe('version 1 project persistence', () => {
  it('round trips backup plus timbre and lock fields, and rejects future or invalid projects', () => {
    const demo = createDemo('funk');
    demo.tracks[0] = { ...demo.tracks[0], preset: 'jazz-grand', locked: true, role: 'harmony', effects: { tone: 0.6 } };
    expect(decodeProject(encodeProject(demo))).toEqual(demo);
    expect(() => decodeProject(JSON.stringify({ ...demo, version: 2 }))).toThrow(/版本/);
    demo.tracks[0].notes[0].velocity = 0;
    expect(() => decodeProject(JSON.stringify(demo))).toThrow(/力度/);
    expect(() => decodeProject('{')).toThrow(/无法读取/);
  });

  it('keeps a stale draft revision until the user reloads explicitly', async () => {
    const initial = createProject();
    const latest = { ...initial, bpm: 150 };
    let revision = 2;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/studio/projects') return response([{ project: initial, revision }]);
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { baseRevision: number; project: typeof initial };
        if (body.baseRevision < revision) return response({ error: '工程已被更新' }, 409);
        return response({ project: body.project, revision: ++revision });
      }
      return response({ project: latest, revision });
    });
    vi.stubGlobal('fetch', fetcher);
    expect(await listProjects()).toEqual([initial]);
    revision = 3;
    expect(await getProjectRevision(initial.id)).toBe(3);
    await expect(saveProject({ ...initial, bpm: 80 })).rejects.toBeInstanceOf(StudioRequestError);
    expect(await loadProject(initial.id)).toEqual(latest);
    await saveProject({ ...latest, bpm: 160 });
    expect(revision).toBe(4);
  });

  it('reads old IndexedDB only for an explicit copy and retains the old entry', async () => {
    const original = createProject('旧编曲');
    const db = new Dexie('midi-sketch-studio');
    db.version(1).stores({ projects: '&id,updatedAt', settings: '&key' });
    await db.table('projects').put(original);
    const received: unknown[] = [];
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { project: typeof original };
        received.push(body);
        return response({ project: body.project, revision: 1 }, 201);
      }
      return response({ project: original, revision: 1 });
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      expect((await listLegacyBrowserProjects()).some((value) => value.id === original.id)).toBe(true);
      expect(fetcher).not.toHaveBeenCalled();
      const migrated = await importLegacyBrowserProject(original.id);
      expect(migrated.id).not.toEqual(original.id);
      expect(received).toEqual([{ baseRevision: 0, project: migrated, migration: true }]);
      expect(await db.table('projects').get(original.id)).toEqual(original);
    } finally {
      db.close();
    }
  });
});
