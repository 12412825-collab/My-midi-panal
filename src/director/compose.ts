import { presetById } from '../project/instrument-presets';
import { BAR, createProject, createTrack } from '../project/model';
import type { Note, Project, Track } from '../project/model';
import { composeBar } from './patterns';
import { createStyleSpec } from './recipes';
import type { DirectorPart, DirectorState, GenerationOptions, StyleSpec } from './types';
import { validateStyleSpec } from './validation.mjs';

const defaultSeed = 0x65ca2191;

function hashText(value: string) {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

function notePrefix(trackId: string) {
  const id = trackId.length <= 105 ? trackId : trackId.slice(0, 94) + ':' + hashText(trackId);
  return id + ':b';
}

function randomFor(seed: number, variant: number, role: string, bar: number) {
  for (const character of role) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619) >>> 0;
  let state = (seed ^ Math.imul(bar + 1, 2246822519) ^ Math.imul(variant + 1, 3266489917)) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let output = Math.imul(state ^ state >>> 15, state | 1);
    output ^= output + Math.imul(output ^ output >>> 7, output | 61);
    return ((output ^ output >>> 14) >>> 0) / 4294967296;
  };
}

function integer(value: number, min: number, max: number, field: string) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(field + ' 需要 ' + min + '–' + max + ' 的整数');
  return value;
}

function noteOrder(a: Note, b: Note) {
  return a.start - b.start || a.pitch - b.pitch || a.id.localeCompare(b.id);
}

function applyPartMix(track: Track, part: DirectorPart): Track {
  const preset = presetById(part.preset);
  if (!preset) throw new Error('未知音色预设 ' + part.preset);
  return {
    ...track, instrument: preset.instrument, preset: preset.id, effects: { ...part.mix.effects },
    volume: Math.pow(10, part.mix.gainDb / 20), pan: part.mix.pan, reverb: part.mix.reverb,
  };
}

export function applyStyle(project: Project, input: StyleSpec, options: GenerationOptions = {}): Project {
  const spec = validateStyleSpec(input);
  const seed = integer(options.seed ?? project.director?.seed ?? defaultSeed, 0, 0xffffffff, '种子');
  const variant = integer(options.variant ?? 0, 0, 255, '方案');
  if (options.prompt && options.prompt.length > 4000) throw new Error('曲风描述最长 4000 字符');
  const range = options.range ?? { startBar: 0, endBar: spec.bars };
  integer(range.startBar, 0, spec.bars - 1, '起始小节');
  integer(range.endBar, range.startBar + 1, spec.bars, '结束小节');
  if (options.role && !spec.parts.some(part => part.role === options.role)) throw new Error('曲风中没有指定声部');
  const partial = Boolean(options.range || options.role);
  const sourceIds = new Set(project.director?.generatedTrackIds ?? []);
  const protectedIds = new Set([...spec.constraints.lockedTrackIds, ...project.tracks.filter(track => track.locked).map(track => track.id)]);
  const isMelody = (track: Track) => track.instrument !== 'drums' && track.notes.length > 0;
  const userLead = spec.constraints.preserveUserMelody ? (
    project.tracks.find(track => track.id === options.leadTrackId && isMelody(track))
    || project.tracks.find(track => track.role === 'lead' && isMelody(track) && (!sourceIds.has(track.id) || protectedIds.has(track.id)))
    || project.tracks.find(track => isMelody(track) && !sourceIds.has(track.id))
  ) : undefined;
  if (userLead) protectedIds.add(userLead.id);
  const tracks = project.tracks.map(track => userLead?.id === track.id && !track.locked && !partial ? { ...track, locked: true } : track);
  const reserved = new Set<string>();
  for (const part of spec.parts) {
    if (options.role && options.role !== part.role) continue;
    if (userLead && part.role === 'lead') continue;
    const lockedPart = tracks.some(track => track.role === part.role && protectedIds.has(track.id));
    if (lockedPart) continue;
    const instrument = presetById(part.preset)?.instrument;
    if (!instrument) throw new Error('未知音色预设 ' + part.preset);
    let track = tracks.find(item => item.role === part.role && sourceIds.has(item.id) && !protectedIds.has(item.id));
    if (!track && !partial) {
      track = tracks.find(item => !item.notes.length && !item.role && !reserved.has(item.id) &&
        !protectedIds.has(item.id) && item.instrument === instrument);
    }
    const tracked = Boolean(track);
    if (!track) {
      if (tracks.length >= 128) throw new Error('无法继续添加轨道。此工程已达到 128 条轨道。');
      const prefix = project.id.slice(0, 96) + '-generated-' + part.role;
      let id = prefix, sequence = 0;
      while (tracks.some(item => item.id === id)) id = prefix + '-' + ++sequence;
      track = { ...createTrack(tracks.length, instrument), id };
    }
    reserved.add(track.id);
    const generatedPrefix = notePrefix(track.id);
    const fresh: Note[] = [];
    for (let bar = range.startBar; bar < range.endBar; bar++) {
      const section = spec.sections.find(item => item.startBar <= bar && bar < item.endBar)!;
      if (!section.roles.includes(part.role)) continue;
      const random = randomFor(seed, variant, part.role, bar);
      const notes = composeBar(spec, part, section, bar, variant, random);
      notes.forEach((note, index) => fresh.push({ ...note, id: generatedPrefix + bar + ':' + index }));
    }
    const kept = tracked ? track.notes.filter(note => {
      // A recorded or drawn overlay inside a generated track has its own ID.
      if (!note.id.startsWith(generatedPrefix)) return true;
      if (!partial) return false;
      return note.start < range.startBar * BAR || note.start >= range.endBar * BAR;
    }) : [];
    const existingMusic = tracked && sourceIds.has(track.id);
    const base = existingMusic && (partial || options.preserveMix)
      ? track : applyPartMix(track, part);
    const changed: Track = {
      ...base, name: existingMusic ? track.name : part.name, role: part.role, notes: [...kept, ...fresh].sort(noteOrder),
    };
    if (tracked) tracks[tracks.findIndex(item => item.id === track.id)] = changed;
    else tracks.push(changed);
    sourceIds.add(track.id);
  }
  const director: DirectorState = {
    version: 1, spec, seed, variant,
    prompt: options.prompt ?? project.director?.prompt ?? '',
    generatedTrackIds: tracks.filter(track => sourceIds.has(track.id)).map(track => track.id),
  };
  return {
    ...project,
    bpm: partial ? project.bpm : spec.bpm,
    loop: partial ? project.loop : { enabled: project.loop.enabled, start: 0, end: spec.bars * BAR },
    tracks,
    director,
  };
}

export function generateAlternatives(project: Project, spec: StyleSpec, options: GenerationOptions = {}): Project[] {
  const first = integer(options.variant ?? 0, 0, 255, '方案起点');
  return Array.from({ length: 3 }, (_, index) => applyStyle(project, spec, { ...options, variant: (first + index) % 256 }));
}

export function createDirectorDemo(id: 'dreamy_post_punk_v1' | 'jazz_trio'): Project {
  const project = createProject(id === 'jazz_trio' ? 'Jazz Trio Demo · 灯下练习' : 'Dreamy Post-Punk Demo · 冷光');
  return applyStyle({ ...project, tracks: [] }, createStyleSpec(id), { seed: id === 'jazz_trio' ? 1589 : 132763 });
}
