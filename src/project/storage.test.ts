import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { createDemo, createProject } from "./model";
import { decodeProject, encodeProject, getActiveProject, listProjects, loadProject, saveProject, setActiveProject } from "./storage";

describe("version 1 project persistence", () => {
  it("round trips a complete backup and rejects unsupported or invalid projects", () => {
    const demo = createDemo("funk");
    expect(decodeProject(encodeProject(demo))).toEqual(demo);
    expect(() => decodeProject(JSON.stringify({ ...demo, version: 2 }))).toThrow(/版本/);
    demo.tracks[0].notes[0].velocity = 0;
    expect(() => decodeProject(encodeProject(demo))).toThrow(/力度/);
    expect(() => decodeProject("{")).toThrow(/无法读取/);
  });

  it("restores edited notes, active project and project list across module reload", async () => {
    const draft = createDemo("pop");
    draft.tracks[0].notes[0].velocity = 117;
    await saveProject(draft);
    const nearby = { ...createProject("另一首"), updatedAt: draft.updatedAt + 100 };
    await saveProject(nearby);
    await setActiveProject(draft.id);
    expect(await listProjects()).toEqual([nearby, draft]);
    expect(await loadProject(draft.id)).toEqual(draft);
    expect(await getActiveProject()).toEqual(draft);
    vi.resetModules();
    const reloaded = await import("./storage");
    expect(await reloaded.getActiveProject()).toEqual(draft);
    await reloaded.setActiveProject("missing");
    expect(await reloaded.getActiveProject()).toEqual(nearby);
  });
});
