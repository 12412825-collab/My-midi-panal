import { describe, expect, it } from "vitest";
import { BAR, PPQ, addAccompaniment, createDemo, createProject, projectEnd, quantizeNotes, secondsToTick, tickToSeconds } from "./model";

describe("the project clock", () => {
  it.each([60, 84, 110, 120, 173.5, 240])("converts ticks to seconds and back at %d BPM", (bpm) => {
    expect(tickToSeconds(PPQ, bpm)).toBeCloseTo(60 / bpm, 10);
    expect(secondsToTick(tickToSeconds(BAR * 3 + 125, bpm), bpm)).toBe(BAR * 3 + 125);
  });

  it("snaps only starts to the selected subdivision and keeps the original", () => {
    const source = [{ id: "n1", pitch: 60, start: 172, duration: 178, velocity: 87 }];
    expect(quantizeNotes(source, 4)[0]).toMatchObject({ start: 0, duration: 178, velocity: 87 });
    expect(quantizeNotes(source, 8)[0].start).toBe(240);
    expect(quantizeNotes(source, 16)[0].start).toBe(120);
    expect(source[0].start).toBe(172);
  });

  it("keeps empty projects playable for a bar and expands to cover notes", () => {
    const project = createProject();
    expect(project.tracks).toHaveLength(4);
    expect(projectEnd(project)).toBe(BAR);
    project.tracks[2].notes = [{ id: "n1", pitch: 60, start: BAR - 20, duration: 40, velocity: 70 }];
    expect(projectEnd(project)).toBe(BAR * 2);
  });
});

describe("original backing patterns", () => {
  it.each(["chill", "funk", "pop"] as const)("builds a complete four-bar %s demo", (style) => {
    const project = createDemo(style);
    expect(projectEnd(project)).toBe(BAR * 4);
    expect(project.tracks.filter((track) => track.notes.length)).toHaveLength(4);
    expect(project.tracks.find((track) => track.instrument === "drums")?.notes.some((note) => note.pitch === 36)).toBe(true);
  });

  it("fills empty tracks and never overwrites an existing performance", () => {
    const demo = createDemo("chill");
    const newProject = addAccompaniment(demo, "funk");
    expect(newProject.tracks).toHaveLength(demo.tracks.length + 3);
    expect(newProject.tracks.slice(0, demo.tracks.length)).toEqual(demo.tracks);
    expect(newProject.bpm).toBe(demo.bpm);
  });
});
