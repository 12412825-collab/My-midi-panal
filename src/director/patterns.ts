import { BAR, PPQ } from '../project/model';
import { mod12 } from './harmony';
import { composeSignaturePhrase } from './phrases';
import type { DirectorPart, Section, StyleSpec } from './types';
import { parseChord } from './validation.mjs';

type Chord = ReturnType<typeof parseChord>;
type AddNote = (sixteenth: number, pitch: number, length: number, velocity: number) => void;
const STEP = PPQ / 4;
const guitarStrings = [40, 45, 50, 55, 59, 64];
const openGuitar: Record<string, number[]> = {
  Em: [40, 47, 52, 55, 59, 64], C: [48, 52, 55, 60, 64], G: [43, 47, 50, 55, 59, 67],
  D: [50, 57, 62, 66], Am: [45, 52, 57, 60, 64], E: [40, 47, 52, 56, 59, 64], A: [45, 52, 57, 61, 64],
};

export function targetPitch(pc: number, around: number, low: number, high: number): number {
  const start = low + mod12(pc - low);
  const end = high - mod12(high - pc);
  return Math.max(start, Math.min(end, start + Math.round((around - start) / 12) * 12));
}

export function guitarVoicing(chord: Chord, symbol: string): number[] {
  if (openGuitar[symbol]) return [...openGuitar[symbol]];
  const chordClasses = chord.intervals.map(interval => mod12(chord.root + interval));
  const candidates: { pitches: number[]; score: number }[] = [];
  for (let fret = 0; fret <= 11; fret++) {
    const pitches = guitarStrings.flatMap(string => {
      const positions = Array.from({ length: 5 }, (_, index) => string + fret + index);
      const best = positions.find(pitch => chordClasses.includes(mod12(pitch)));
      return best === undefined ? [] : [best];
    });
    const classes = new Set(pitches.map(mod12));
    candidates.push({ pitches, score: classes.size * 10 + (mod12(pitches[0]) === chord.bass ? 2 : 0) - fret * .25 });
  }
  candidates.sort((a, b) => b.score - a.score);
  return [...new Set(candidates[0].pitches)].sort((a, b) => a - b);
}

function chordVoicing(chord: Chord, previous: Chord, around: number): number[] {
  const base = targetPitch(chord.root, around, 45, 68);
  const previousRoot = targetPitch(previous.root, around, 45, 68);
  const before = previous.intervals.map(step => previousRoot + step);
  const intervals = chord.intervals.length >= 5 ? [0, chord.intervals[1], ...chord.intervals.slice(-2)] : chord.intervals;
  const options = intervals.map((_, index) => {
    const inversion = intervals.map((_, voice) => {
      const step = index + voice;
      return base + intervals[step % intervals.length] + (step >= intervals.length ? 12 : 0);
    });
    if (inversion.at(-1)! > around + 18) return inversion.map(pitch => pitch - 12);
    return inversion;
  });
  const score = (pitches: number[]) => pitches.reduce((weight, pitch, index) =>
    weight + Math.abs(pitch - (before[index] ?? before.at(-1)!)) + Math.max(0, pitch - 76) * .6, 0);
  return options.sort((a, b) => score(a) - score(b))[0];
}

function kickSteps(spec: StyleSpec, highEnergy: boolean): number[] {
  switch (spec.groove) {
    case 'four-on-floor': return [0, 4, 8, 12];
    case 'funk': return highEnergy ? [0, 3, 7, 8, 11, 14] : [0, 7, 10];
    case 'lofi': return highEnergy ? [0, 6, 10, 14] : [0, 9];
    case 'brush-swing': return highEnergy ? [0, 8] : [0];
    case 'half-time': return highEnergy ? [0, 3, 10, 14] : [0, 10];
    case 'cinematic': return highEnergy ? [0, 8, 14] : [0];
    default: return highEnergy ? [0, 6, 8, 10] : [0, 8];
  }
}

function drums(spec: StyleSpec, section: Section, bar: number, highEnergy: boolean, variant: number, add: AddNote) {
  const brush = spec.groove === 'brush-swing';
  const quiet = section.intensity < .55;
  const kick = kickSteps(spec, highEnergy);
  const snare = spec.groove === 'half-time' || spec.groove === 'cinematic' ? [8] : [4, 12];
  const hats = brush ? [0, 4, 6, 8, 12, 14]
    : (quiet && spec.density < .75) || spec.groove === 'cinematic' ? [0, 4, 8, 12]
      : [0, 2, 4, 6, 8, 10, 12, 14];
  kick.forEach((step, index) => add(step, 36, brush ? 43 : 70, (brush ? 65 : 96) - (index % 2) * 7));
  snare.forEach(step => add(step, 38, 82, brush ? 61 : quiet ? 85 : 97));
  hats.forEach((step, index) => add(step, brush ? 51 : step === 14 && highEnergy && (bar + variant) % 2 === 1 ? 46 : 42,
    54, brush ? 49 + (index % 2) * 6 : step % 4 === 0 ? 69 : 53));
  if (section.intensity >= .7 && bar + 1 === section.endBar) {
    add(13, 38, 54, 71);
    add(15, brush ? 38 : 45, 75, 79);
  }
  if (section.intensity > .8 && bar === section.startBar && !brush) add(0, 49, 335, 84);
}

function bass(spec: StyleSpec, chord: Chord, following: Chord, bar: number, highEnergy: boolean, variant: number, add: AddNote) {
  const root = targetPitch(chord.bass, 40, 31, 50);
  const fifth = targetPitch(chord.root + 7, root + 4, 32, 57);
  const fourthBeat = targetPitch(following.bass, 41, 33, 51);
  const third = targetPitch(chord.root + chord.intervals[1], root + 2, 32, 53);
  const kick = kickSteps(spec, highEnergy);
  const modes = [spec.bassMode, spec.bassMode === 'sparse' ? 'driving' : 'sparse', spec.bassMode === 'syncopated' ? 'walking' : 'syncopated'];
  const mode = modes[variant % modes.length];
  if (mode === 'walking') {
    [root, third, fifth, fourthBeat - (root >= fourthBeat ? -1 : 1)].forEach((pitch, index) =>
      add(index * 4, pitch, 410, index === 0 ? 94 : 84 + index));
    return;
  }
  if (mode === 'sparse') {
    add(0, root, highEnergy ? 820 : 1130, highEnergy ? 95 : 81);
    if (highEnergy) add(kick.find(step => step >= 7) ?? 8, fifth, 540, 77);
    if (bar % 4 === 3) add(14, fourthBeat, 170, 70);
    return;
  }
  if (mode === 'syncopated') {
    const positions = [...new Set([0, 3, 7, kick.find(step => step >= 8) ?? 8, 11, 14])];
    const pitches = [root, root, fifth, root, third, bar % 2 ? fourthBeat : root + 12];
    positions.forEach((step, index) => add(step, pitches[index], index % 2 ? 125 : 195, index % 3 ? 82 : 97));
    return;
  }
  const riff = [root, root, fifth, root + 12, root, root, fifth, bar % 4 === 3 ? fourthBeat : third];
  riff.forEach((pitch, index) => {
    const step = index * 2;
    const accent = kick.includes(step);
    add(step, pitch, accent ? 216 : 178, accent ? 98 : index % 2 === 0 ? 84 : 76);
  });
}

function harmonize(spec: StyleSpec, part: DirectorPart, section: Section, chord: Chord, previous: Chord, symbol: string,
  bar: number, highEnergy: boolean, variant: number, add: AddNote) {
  const guitar = part.role === 'clean-guitar' || part.role === 'fuzz-guitar' || part.preset.endsWith('guitar');
  const voicing = guitar ? guitarVoicing(chord, symbol) : chordVoicing(chord, previous, part.role === 'texture' ? 59 : 53);
  if (!voicing.length) return;
  const strike = (time: number, duration: number, strength: number, pitches = voicing) => pitches.forEach((pitch, index) =>
    add(time + (guitar ? index * .07 : 0), pitch, duration, strength - index * (guitar ? 2 : 1)));
  if (part.role === 'texture') {
    if (bar % 2 === 0 || section.intensity > .86) strike(0, BAR - 64, 46, voicing.slice(0, 3));
    return;
  }
  if (part.role === 'fuzz-guitar') {
    const power = voicing.filter(pitch => [0, 7].includes(mod12(pitch - chord.root))).slice(0, 3);
    const chosen = power.length >= 2 ? power : voicing.slice(0, 3);
    strike(0, highEnergy ? 735 : 1360, 87, chosen);
    if (highEnergy) strike(8, spec.harmonyPattern === 'riff' ? 410 : 880, 75, chosen);
    return;
  }
  if (spec.harmonyPattern === 'strum' || spec.harmonyPattern === 'riff') {
    const pattern = spec.harmonyPattern === 'riff' ? [0, 3, 6, 8, 11, 14] : highEnergy ? [0, 4, 8, 11, 14] : [0, 8];
    pattern.forEach((time, index) => strike(time, spec.harmonyPattern === 'riff' ? 130 : index % 2 ? 170 : 345,
      index % 2 ? 69 : 85, guitar && spec.harmonyPattern === 'riff' ? voicing.slice(0, 3) : voicing));
    return;
  }
  if (spec.harmonyPattern === 'comping' || spec.harmonyPattern === 'syncopated') {
    const jazz = spec.harmonyPattern === 'comping';
    const rhythm = jazz ? bar % 2 ? [2, 8, 13] : [0, 6, 10]
      : highEnergy ? [1, 5, 9, 13] : [0, 7, 12];
    const chosen = jazz && spec.arrangement === 'trio' && voicing.length >= 4 ? voicing.slice(1) : voicing;
    rhythm.forEach((time, index) => strike(time, jazz ? 230 + index * 28 : 142, (jazz ? 71 : 78) - index * 3, chosen));
    return;
  }
  if (spec.harmonyPattern === 'sustain') { strike(0, BAR - 72, 58, voicing); return; }
  const arp = highEnergy ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 4, 6, 10, 12];
  const tones = [0, 2, 3, 1, 2, 3, 1, 4];
  arp.forEach((time, index) => {
    const pitch = voicing[(tones[index] + (index >= 4 ? (variant % 2) : 0)) % voicing.length];
    add(time, pitch, index % 2 ? 170 : 225, index % 4 === 0 ? 86 : 71);
  });
}

function theme(chord: Chord, part: DirectorPart, section: Section, bar: number, variant: number, add: AddNote) {
  if (part.role === 'counter' && bar % 2 === 0) return;
  const counter = part.role === 'counter';
  const contour = [[2, 1, 0], [1, 2, 1], [2, 0, 1], [1, 0, 0]][(bar + Math.floor(variant / 3)) % 4];
  const pattern = counter ? [8, 12] : (bar % 4 === 3 ? [2, 6, 10] : [1, 5, 11]);
  pattern.forEach((time, index) => {
    const pc = chord.root + chord.intervals[contour[index] % chord.intervals.length];
    const center = counter ? 66 : 72 + (bar % 4 === 2 && section.intensity > .82 ? 4 : 0);
    const pitch = targetPitch(pc, center, counter ? 58 : 63, counter ? 74 : 84);
    add(time, pitch, index === pattern.length - 1 ? 550 : 310, (counter ? 65 : 86) - index * 4);
  });
}

export function composeBar(spec: StyleSpec, part: DirectorPart, section: Section, bar: number, variant: number, random: () => number) {
  const symbol = spec.chords[bar % spec.chords.length];
  const chord = parseChord(symbol);
  const previous = parseChord(spec.chords[(bar - 1 + spec.chords.length) % spec.chords.length]);
  const following = parseChord(spec.chords[(bar + 1) % spec.chords.length]);
  const highEnergy = .33 * spec.density + .31 * section.intensity + .29 * spec.energy + .22 * part.weight / 100 > .59;
  const velocityScale = .61 + section.intensity * .27 + spec.energy * .15;
  const events: { start: number; pitch: number; duration: number; velocity: number }[] = [];
  const add: AddNote = (step, pitch, duration, velocity) => {
    const character = (random() - .5) * spec.humanize;
    const swingUnit = spec.groove === 'brush-swing' ? STEP * 2 : STEP;
    const swing = step % 4 === 2 ? spec.swing * swingUnit : 0;
    const drift = step === 0 ? 0 : Math.round(character * 34);
    const start = Math.min(BAR - 1, Math.max(0, Math.round(step * STEP + swing + drift)));
    const strength = Math.round(velocity * velocityScale + character * 20);
    events.push({
      start: bar * BAR + start,
      pitch,
      duration: Math.min(BAR - start, Math.max(1, Math.round(duration))),
      velocity: Math.min(127, Math.max(1, strength)),
    });
  };
  const styled = composeSignaturePhrase({
    spec, part, section, bar, variant, chord, following, add, pitch: targetPitch,
    guitar: () => guitarVoicing(chord, symbol),
    keys: center => chordVoicing(chord, previous, center),
  });
  if (!styled) {
    if (part.role === 'drums') drums(spec, section, bar, highEnergy, variant, add);
    else if (part.role === 'bass') bass(spec, chord, following, bar, highEnergy, variant, add);
    else if (part.role === 'lead' || part.role === 'counter') theme(chord, part, section, bar, variant, add);
    else {
      harmonize(spec, part, section, chord, previous, symbol, bar, highEnergy, variant, add);
      if (part.role === 'harmony' && (spec.arrangement === 'trio' || spec.arrangement === 'solo') && bar % 4 !== 3) {
        theme(chord, part, section, bar, variant, add);
      }
    }
  }
  return events.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
