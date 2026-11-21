import { BAR, PPQ, createProject, projectEnd } from '../project/model';
import type { Note, Project } from '../project/model';
import { applyStyle } from './compose';
import { createStyleSpec, planSections } from './recipes';

export const styleComparisonRecipeIds = [
  'dreamy_post_punk_v1', 'dream_pop', 'shoegaze', 'jazz_trio', 'neo_soul',
] as const;
export const styleComparisonBpm = 112;
const comparisonBars = 16;
const comparisonSeed = 0x53c72031;
const slotTicks = PPQ / 4;

export function createStyleComparisonDemo(recipeId: string, seed = comparisonSeed): Project {
  const spec = createStyleSpec(recipeId);
  spec.bpm = styleComparisonBpm;
  spec.tempoRange = [Math.min(spec.bpm, spec.tempoRange[0]), Math.max(spec.bpm, spec.tempoRange[1])];
  spec.bars = comparisonBars;
  spec.sections = planSections(spec.arrangement, spec.bars, spec.parts);
  spec.provenance.explicit.push('统一比较条件：112 BPM，4/4，16 小节');
  const project = {
    ...createProject(spec.genre + ' · 16 小节曲风对比'),
    id: 'compare-' + recipeId + '-' + seed.toString(36),
    updatedAt: 0,
    tracks: [],
  };
  return applyStyle(project, spec, { seed });
}

function median(values: readonly number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function divisionOnsets(notes: readonly Note[]) {
  const slots = new Array<number>(16).fill(0);
  for (const note of notes) slots[Math.min(15, Math.round(note.start % BAR / slotTicks))]++;
  return slots;
}

function maximumAttackSize(notes: readonly Note[]) {
  const chronological = notes.slice().sort((a, b) => a.start - b.start);
  let max = 0;
  let origin = Number.NEGATIVE_INFINITY;
  const group = new Set<number>();
  for (const note of chronological) {
    if (note.start - origin > 35 || Math.floor(note.start / BAR) !== Math.floor(origin / BAR)) {
      group.clear();
      origin = note.start;
    }
    group.add(note.pitch);
    max = Math.max(max, group.size);
  }
  return max;
}

export function measureStyleMidi(project: Project) {
  const spec = project.director?.spec;
  const bars = spec?.bars ?? Math.ceil(projectEnd(project) / BAR);
  const sections = (spec?.sections ?? [{ name: 'Project', startBar: 0, endBar: bars }]).map(section => {
    const roles = project.tracks.map(track => ({
      role: track.role || track.instrument,
      notes: track.notes.reduce((total, note) => total + Number(
        note.start >= section.startBar * BAR && note.start < section.endBar * BAR,
      ), 0),
    }));
    const total = roles.reduce((sum, role) => sum + role.notes, 0);
    return {
      name: section.name, startBar: section.startBar, endBar: section.endBar, total,
      notesPerBar: Math.round(total / (section.endBar - section.startBar) * 100) / 100, roles,
    };
  });
  const tracks = project.tracks.map(track => {
    const frequencies = new Map<number, number>();
    for (const note of track.notes) frequencies.set(note.pitch, (frequencies.get(note.pitch) ?? 0) + 1);
    const summary = {
      role: track.role || track.instrument, notes: track.notes.length,
      medianDurationTicks: median(track.notes.map(note => note.duration)),
      medianVelocity: median(track.notes.map(note => note.velocity)), maxAttackNotes: maximumAttackSize(track.notes),
      pitches: Array.from(frequencies, ([pitch, count]) => ({ pitch, count })).sort((a, b) => a.pitch - b.pitch),
      onsetSlots: divisionOnsets(track.notes),
    };
    if (track.role !== 'drums') return summary;
    return {
      ...summary,
      kickSlots: divisionOnsets(track.notes.filter(note => note.pitch === 36)),
      snareSlots: divisionOnsets(track.notes.filter(note => note.pitch === 38)),
      rideCount: frequencies.get(51) ?? 0,
    };
  });
  return {
    recipeId: spec?.recipeId ?? null, bpm: project.bpm, meter: spec?.meter ?? '4/4', ppq: PPQ, bars,
    notes: tracks.reduce((sum, track) => sum + track.notes, 0), tracks, sections,
  };
}
