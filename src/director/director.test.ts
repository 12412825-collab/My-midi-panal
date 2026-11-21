import { describe, expect, it } from 'vitest';
import { BAR, createProject } from '../project/model';
import type { Note } from '../project/model';
import {
  analyzeMelody, applyStyle, chordSequence, createAiPrompt, createDirectorDemo, createStyleSpec, generateAlternatives,
  parseStyle, styleRecipes, validateStyleSpec,
} from './index';

const postPunk = 'dreamy_post_punk_v1' as const;

describe('StyleSpec', () => {
  it('extracts Chinese and mixed-language fields separately from defaults', () => {
    const spec = parseStyle('阴郁、朦胧、焦躁的后朋克，像 Dream Pop / Shoegaze 方向。稍快，贝斯明显，清亮 Chorus 吉他和带失真的大混响吉他。和弦：Em – C – G – D。');
    expect(spec.recipeId).toBe(postPunk);
    expect(spec.subgenres).toEqual(['Dream Pop', 'Shoegaze']);
    expect(spec.moods).toEqual(expect.arrayContaining(['dreamy', 'melancholic', 'restless']));
    expect(spec.bpm).toBeGreaterThan(132);
    expect(spec.chords).toEqual(['Em', 'C', 'G', 'D']);
    expect(spec.provenance.explicit).toContain('和弦：Em – C – G – D');
    expect(spec.provenance.inferred).toContain('拍号：4/4');
    expect(spec.parts.find(part => part.role === 'bass')?.mix.gainDb).toBe(-5.5);
  });

  it('supports tempo ranges, chord degrees, keys, and 4/4 fallback with a warning', () => {
    const spec = parseStyle('Jazz piano solo in Bb major, 88–104 BPM, 8 bars, 3/4. Chords: Imaj7 – vi7 – ii7 – V7.');
    expect(spec.recipeId).toBe('jazz_piano');
    expect(spec.tempoRange).toEqual([88, 104]);
    expect(spec.key).toBe('Bb');
    expect(spec.chords).toEqual(['Bbmaj7', 'Gm7', 'Cm7', 'F7']);
    expect(spec.sections.at(-1)?.endBar).toBe(8);
    expect(spec.provenance.warnings.some(line => line.includes('4/4'))).toBe(true);
    expect(chordSequence('i | bVI | bIII | bVII', 'E', 'minor')).toEqual(['Em', 'C', 'G', 'D']);
  });

  it('reports defaults and rejects invalid values before touching a project', () => {
    const fromPrompt = parseStyle('听起来梦幻、阴郁一点');
    expect(fromPrompt.provenance.inferred.some(value => value.includes('无明确曲风'))).toBe(true);
    const spec = createStyleSpec(postPunk);
    expect(() => validateStyleSpec({ ...spec, bpm: NaN })).toThrow('StyleSpec.bpm');
    expect(() => validateStyleSpec({ ...spec, chords: ['H#'] })).toThrow('不支持的和弦');
    expect(() => validateStyleSpec({ ...spec, parts: [{ ...spec.parts[0], weight: 24 }] })).toThrow('weight');
    expect(() => validateStyleSpec({ ...spec, sections: spec.sections.slice(1) })).toThrow('startBar');
    expect(createAiPrompt(spec)).toContain('132 BPM');
  });
});

describe('deterministic original arrangement', () => {
  it('turns every recipe into playable nonempty roles with bounded notes', () => {
    expect(styleRecipes).toHaveLength(15);
    for (const recipe of styleRecipes) {
      const spec = createStyleSpec(recipe.id);
      const project = applyStyle({ ...createProject(), tracks: [] }, spec, { seed: 1234 });
      expect(project.tracks.map(track => track.role)).toEqual(spec.parts.map(part => part.role));
      for (const track of project.tracks) {
        expect(track.notes.length).toBeGreaterThan(0);
        for (const note of track.notes) {
          expect(Number.isInteger(note.start) && Number.isInteger(note.pitch)).toBe(true);
          expect(note.pitch).toBeGreaterThanOrEqual(0);
          expect(note.pitch).toBeLessThanOrEqual(127);
          expect(note.start + note.duration).toBeLessThanOrEqual(spec.bars * BAR);
        }
      }
    }
  });

  it('creates 16-bar Post-Punk and Jazz Trio demos with distinct voiced parts', () => {
    const demo = createDirectorDemo(postPunk);
    const jazz = createDirectorDemo('jazz_trio');
    expect(demo.bpm).toBe(132);
    expect(demo.loop.end).toBe(16 * BAR);
    expect(demo.tracks.map(track => track.role)).toEqual(['drums', 'bass', 'clean-guitar', 'fuzz-guitar', 'lead', 'texture']);
    expect(jazz.tracks.map(track => track.preset)).toEqual(['jazz-brushes', 'upright-bass', 'jazz-grand']);
    const drums = demo.tracks[0].notes;
    const bass = demo.tracks[1].notes;
    const fuzz = demo.tracks[3].notes;
    for (let bar = 0; bar < 16; bar++) {
      expect(drums.some(note => note.pitch === 36 && note.start === bar * BAR)).toBe(true);
      expect(bass.some(note => note.start === bar * BAR)).toBe(true);
    }
    expect(fuzz.every(note => note.start >= 8 * BAR)).toBe(true);
    expect(demo.tracks[2].preset).toBe('chorus-guitar');
    expect(demo.tracks[3].preset).toBe('fuzz-guitar');
  });

  it('reproduces fixed seeds, protects locks and hand-written notes, and offers distinct bass candidates', () => {
    const base = createProject();
    const original: Note = { id: 'user-take', pitch: 67, start: 359, duration: 759, velocity: 88 };
    base.tracks[0].notes = [original];
    const spec = createStyleSpec(postPunk);
    const options = { seed: 2026, leadTrackId: base.tracks[0].id };
    const arranged = applyStyle(base, spec, options);
    expect(arranged).toEqual(applyStyle(base, spec, options));
    const lead = arranged.tracks.find(track => track.id === base.tracks[0].id)!;
    expect(lead.notes).toEqual([original]);
    expect(lead.locked).toBe(true);
    expect(arranged.tracks.filter(track => track.role === 'lead')).toHaveLength(0);
    const target = arranged.tracks.find(track => track.role === 'bass')!;
    const outside = target.notes.filter(note => note.start < 8 * BAR || note.start >= 12 * BAR);
    const overlay: Note = { id: 'extra-recorded-note', pitch: 44, start: 8 * BAR + 53, duration: 147, velocity: 89 };
    target.notes.push(overlay);
    const variants = generateAlternatives(arranged, spec, { role: 'bass', range: { startBar: 8, endBar: 12 } });
    const results = variants.map(variant => {
      expect(variant.bpm).toBe(arranged.bpm);
      expect(variant.loop).toEqual(arranged.loop);
      expect(variant.tracks.filter(track => track.role !== 'bass')).toEqual(arranged.tracks.filter(track => track.role !== 'bass'));
      const bass = variant.tracks.find(track => track.role === 'bass')!;
      expect(bass.notes.filter(note => note.start < 8 * BAR || note.start >= 12 * BAR)).toEqual(outside);
      expect(bass.notes).toContainEqual(overlay);
      return bass.notes.filter(note => note.start >= 8 * BAR && note.start < 12 * BAR);
    });
    expect(new Set(results.map(notes => JSON.stringify(notes))).size).toBe(3);

    const locked = { ...arranged, tracks: arranged.tracks.map(track => track.id === target.id ? { ...track, locked: true } : track) };
    expect(applyStyle(locked, spec, { role: 'bass', variant: 1 }).tracks).toEqual(locked.tracks);
  });

  it('proposes multiple harmony options for an ambiguous four-bar melody', () => {
    const motif = [64, 67, 71, 64].map((pitch, bar) => ({
      id: 'motif-' + bar, pitch, start: bar * BAR, duration: 440, velocity: 90,
    }));
    const result = analyzeMelody(motif);
    expect(result.noteCount).toBe(4);
    expect(result.bars).toBe(4);
    expect(result.keys.length).toBeGreaterThan(1);
    expect(result.alternatives).toHaveLength(3);
    expect(result.range).toEqual([64, 71]);
  });
});
