import { describe, expect, it } from 'vitest';
import { BAR, PPQ } from '../project/model';
import type { Project } from '../project/model';
import { applyStyle, createStyleComparisonDemo, createStyleSpec, measureStyleMidi, styleComparisonRecipeIds } from './index';

const seed = 202621;
const primaryHarmony = ['clean-guitar', 'clean-guitar', 'fuzz-guitar', 'harmony', 'harmony'];
const comparison = styleComparisonRecipeIds.map(id => createStyleComparisonDemo(id, seed));
const stats = comparison.map(measureStyleMidi);
const role = (score: Project, name: string) => score.tracks.find(track => track.role === name)!;

describe('2.1 shared-condition score comparisons', () => {
  it('uses reproducible 16-bar projects with ordinary per-recipe instrument presets', () => {
    for (const [index, id] of styleComparisonRecipeIds.entries()) {
      const project = comparison[index];
      expect(createStyleComparisonDemo(id, seed)).toEqual(project);
      expect(project).toMatchObject({ bpm: 112, loop: { start: 0, end: 16 * BAR } });
      expect(stats[index]).toMatchObject({ recipeId: id, bpm: 112, meter: '4/4', bars: 16, ppq: 480 });
      expect(project.tracks.map(track => track.preset)).toEqual(createStyleSpec(id).parts.map(part => part.preset));
      for (const track of project.tracks) {
        expect(track.notes.length).toBeGreaterThan(0);
        expect(track.notes.every(note => note.start + note.duration <= 16 * BAR)).toBe(true);
      }
    }
  });

  it('keeps same-style MIDI unchanged when presets are substituted', () => {
    for (const project of comparison) {
      const { spec } = project.director!;
      const neutral = { ...spec, parts: spec.parts.map(part => ({ ...part, preset: 'studio-grand' })) };
      const revoiced = applyStyle({ ...project, director: undefined, tracks: [] }, neutral, { seed });
      expect(revoiced.tracks.map(track => track.notes)).toEqual(project.tracks.map(track => track.notes));
    }
  });

  it('produces different drum, bass and accompaniment phrases even over identical chords and a common preset', () => {
    const controls = comparison.map(project => {
      const { spec } = project.director!;
      const neutral = {
        ...spec, key: 'E', mode: 'minor' as const, chords: ['Em', 'C', 'G', 'D'],
        parts: spec.parts.map(part => ({ ...part, preset: 'studio-grand' })),
      };
      return applyStyle({ ...project, director: undefined, tracks: [] }, neutral, { seed });
    });
    const rhythm = (project: Project, name: string) => role(project, name).notes.map(({ start, duration }) => [start, duration]);
    for (const roles of [Array(5).fill('drums'), Array(5).fill('bass'), primaryHarmony]) {
      expect(new Set(controls.map((project, index) => JSON.stringify(rhythm(project, roles[index])))).size).toBe(5);
    }
    expect(new Set(stats.map(report => report.sections.map(section => section.notesPerBar).join(','))).size).toBe(5);
  });

  it('has auditable backbeats, sustain, section growth, walking bass and behind-the-grid snare', () => {
    const snareNotes = (project: Project) => role(project, 'drums').notes.filter(note => note.pitch === 38);
    const grid = (note: { start: number }) => Math.round(note.start % BAR / (PPQ / 4));
    const [postPunk, dreamPop, shoegaze, jazz, neoSoul] = comparison;
    const punkSnare = snareNotes(postPunk);
    expect(punkSnare.filter(note => [4, 12].includes(grid(note))).length).toBeGreaterThanOrEqual(32);
    const dreamSnare = snareNotes(dreamPop);
    expect(dreamSnare.filter(note => grid(note) === 8).length / dreamSnare.length).toBeGreaterThan(.8);
    expect(stats[1].tracks.find(track => track.role === 'bass')?.medianDurationTicks).toBeGreaterThan(PPQ * 2);
    const texture = stats[1].sections[0];
    expect(texture.roles.find(track => track.role === 'drums')?.notes).toBe(0);

    expect(stats[2].sections[2].notesPerBar).toBeGreaterThan(stats[2].sections[0].notesPerBar * 2);
    expect(stats[2].tracks.find(track => track.role === 'fuzz-guitar')?.medianDurationTicks).toBeGreaterThan(1400);
    expect(role(shoegaze, 'fuzz-guitar').notes.every(note => note.start >= 4 * BAR)).toBe(true);

    const jazzRide = stats[3].tracks.find(track => track.role === 'drums');
    expect(jazzRide && 'rideCount' in jazzRide ? jazzRide.rideCount : 0).toBeGreaterThan(60);
    expect(role(jazz, 'bass').notes.every(note => grid(note) % 4 === 0)).toBe(true);

    const lateSnare = snareNotes(neoSoul).filter(note => [4, 12].includes(grid(note)));
    expect(lateSnare).toHaveLength(32);
    expect(lateSnare.every(note => note.start % BAR - grid(note) * PPQ / 4 >= 16)).toBe(true);
    expect(stats[4].tracks.find(track => track.role === 'harmony')?.maxAttackNotes).toBe(4);
  });

  it('retains explicit pattern overrides and the existing lock/region contract', () => {
    const project = comparison[2];
    const { spec } = project.director!;
    const focus = role(project, 'bass');
    const keep = focus.notes.filter(note => note.start < 8 * BAR || note.start >= 10 * BAR);
    const mutedPattern = { ...spec, bassMode: 'sparse' as const };
    const locked = { ...project, tracks: project.tracks.map(track => track.role === 'drums' ? { ...track, locked: true } : track) };
    const regenerated = applyStyle(locked, mutedPattern, { role: 'bass', range: { startBar: 8, endBar: 10 }, seed });
    expect(role(regenerated, 'drums')).toBe(role(locked, 'drums'));
    expect(role(regenerated, 'bass').notes.filter(note => note.start < 8 * BAR || note.start >= 10 * BAR)).toEqual(keep);
    expect(role(regenerated, 'bass').notes.length).toBeLessThan(focus.notes.length);
    expect(regenerated.loop).toBe(project.loop);
  });
});
