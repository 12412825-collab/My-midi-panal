import { BAR } from '../project/model';
import type { DirectorPart, Section, StyleSpec } from './types';
import type { parseChord } from './validation.mjs';

type Chord = ReturnType<typeof parseChord>;
type AddNote = (sixteenth: number, pitch: number, length: number, velocity: number) => void;

interface Phrase {
  spec: StyleSpec;
  part: DirectorPart;
  section: Section;
  bar: number;
  variant: number;
  chord: Chord;
  following: Chord;
  guitar: () => number[];
  keys: (center: number) => number[];
  pitch: (pc: number, center: number, low: number, high: number) => number;
  add: AddNote;
}

type Pattern = (phrase: Phrase) => void;
interface Signature {
  groove: StyleSpec['groove'];
  bassMode: StyleSpec['bassMode'];
  harmonyPattern: StyleSpec['harmonyPattern'];
  patterns: Partial<Record<DirectorPart['role'], Pattern>>;
}

function isBoundary({ section, bar }: Phrase) {
  return section.endBar === bar + 1;
}

function drum(phrase: Phrase, pitch: number, grid: readonly number[], velocity: number, duration = 70) {
  grid.forEach((step, index) => phrase.add(step, pitch, duration, velocity - index % 2 * 6));
}

function strike(phrase: Phrase, step: number, notes: readonly number[], duration: number, velocity: number, spread = 0) {
  notes.forEach((pitch, index) => phrase.add(step + index * spread, pitch, duration, velocity - index * 2));
}

function fifthInterval(chord: Chord) {
  return chord.intervals.find(interval => interval >= 6 && interval <= 8) ?? chord.intervals.at(-1)!;
}

function bassPitches({ chord, following, pitch }: Phrase) {
  const root = pitch(chord.bass, 40, 30, 49);
  const fifth = pitch(chord.root + fifthInterval(chord), root + 5, 32, 57);
  const third = pitch(chord.root + chord.intervals[1], root + 3, 32, 54);
  const next = pitch(following.bass, 42, 31, 53);
  return { root, fifth, third, next };
}

function chordTone(phrase: Phrase, index: number, around: number, low = 59, high = 81) {
  const { chord, pitch } = phrase;
  return pitch(chord.root + chord.intervals[index % chord.intervals.length], around, low, high);
}

function postPunkDrums(phrase: Phrase) {
  const { add, section, bar, spec } = phrase;
  const intro = section.intensity < .6;
  const full = section.intensity > .82 && spec.density >= .55;
  const pickup = (bar - section.startBar) % 4 === 2;
  drum(phrase, 36, intro ? [0, 8] : pickup ? [0, 6, 8, 10] : [0, 8, 10], 97);
  drum(phrase, 38, [4, 12], 97);
  drum(phrase, 42, full ? [0, 2, 4, 6, 8, 10, 12] : [0, 2, 4, 6, 8, 10, 12, 14], 67, 49);
  if (full) add(14, 46, 120, 72);
  if (full && bar === section.startBar) add(0, 49, 330, 83);
  if (isBoundary(phrase)) {
    add(13.5, 38, 63, 72);
    add(15, 45, 78, 80);
  }
}

function postPunkBass(phrase: Phrase) {
  const { root, fifth, third, next } = bassPitches(phrase);
  const { add, section, spec } = phrase;
  const riff = [root, root, fifth, root + 12, root, root, fifth, isBoundary(phrase) ? next : third];
  riff.forEach((pitch, index) => {
    if (spec.density < .45 && index % 2 === 1 && index !== 7) return;
    const strong = index === 0 || index === 4 || (section.intensity > .62 && index === 5);
    add(index * 2, pitch, strong ? 222 : 189, strong ? 100 : index % 2 === 0 ? 87 : 77);
  });
}

function postPunkGuitar(phrase: Phrase) {
  const { add, bar, section, spec } = phrase;
  const notes = phrase.guitar();
  const voices = [1, 3, 4, 2, 3, 4, 2, 1];
  const times = spec.density < .5 ? [0, 2, 6, 8, 12] : [0, 2, 4, 6, 8, 10, 12, 14];
  times.forEach((step, index) => add(step, notes[voices[index] % notes.length], index % 2 ? 164 : 210, index % 4 ? 70 : 84));
  if (section.intensity > .85 && (bar - section.startBar) % 4 === 3 && spec.density >= .55) {
    add(13, notes.at(-1)!, 158, 70);
  }
}

function postPunkLead(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const local = bar - section.startBar;
  if (isBoundary(phrase)) {
    add(2, chordTone(phrase, 1, 68), 350, 81);
    add(10, chordTone(phrase, 0, 69), 680, 73);
  } else if (local % 4 === 0 || local % 4 === 2) {
    add(2, chordTone(phrase, 2, 74), 390, 86);
    add(7, chordTone(phrase, 1, 72), 272, 75);
    add(11, chordTone(phrase, local % 4 === 2 ? 2 : 0, 69), 480, 81);
  } else if (local % 4 === 1) add(5, chordTone(phrase, 1, 71), 520, 74);
}

function dreamPopDrums(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const open = section.intensity > .68;
  const odd = (bar - section.startBar) % 2 === 1;
  drum(phrase, 36, open ? odd ? [0, 7.5, 11] : [0, 5, 11] : [0, 11], open ? 83 : 73);
  add(8.22, 38, 83, open ? 83 : 72);
  drum(phrase, 42, open ? [0, 3, 6, 8, 11, 14] : [2, 6, 10, 14], open ? 61 : 51, 48);
  if (open && odd) add(14.3, 46, 138, 58);
  if (open && bar === section.startBar) add(0, 49, 420, 65);
  if (open && isBoundary(phrase)) add(15, 38, 61, 47);
}

function dreamPopBass(phrase: Phrase) {
  const { add, section, bar } = phrase;
  const { root, fifth, next } = bassPitches(phrase);
  const rise = section.intensity > .68;
  add(0, root, rise ? 1030 : 1510, rise ? 85 : 74);
  if (rise) add((bar - section.startBar) % 2 ? 11 : 10, fifth, 510, 73);
  if (rise && isBoundary(phrase)) add(15, next, 116, 68);
}

function dreamPopGuitar(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const voicing = phrase.guitar().slice(-4);
  const stagger = section.intensity > .68 ? [0, 3, 6, 8, 11, 14] : [0, 3, 6, 10];
  const sequence = bar % 2 === 0 ? [0, 2, 3, 1, 2, 3] : [1, 3, 2, 0, 2, 3];
  stagger.forEach((step, index) => add(step, voicing[sequence[index] % voicing.length], index % 3 === 0 ? 415 : 316, index % 3 === 0 ? 77 : 64));
}

function dreamPopTexture(phrase: Phrase) {
  const range = phrase.keys(62).slice(-3);
  strike(phrase, phrase.section.intensity > .68 ? 0 : 1.5, range, BAR - 245, 56);
}

function dreamPopLead(phrase: Phrase) {
  const { add, bar, section } = phrase;
  if (section.intensity < .45) return;
  const local = (bar - section.startBar) % 4;
  if (local === 0) {
    add(3, chordTone(phrase, 2, 72), 680, 75);
    add(10, chordTone(phrase, 3, 74), 530, 70);
  } else if (local === 2) {
    add(0, chordTone(phrase, 1, 70), 920, 79);
    add(10, chordTone(phrase, 0, 69), 680, 71);
  } else if (local === 3 && section.intensity > .72) add(12, chordTone(phrase, 2, 71), 414, 64);
}

function shoegazeDrums(phrase: Phrase) {
  const { add, bar, section, spec } = phrase;
  const wall = section.intensity > .84 && spec.density >= .55;
  const sparse = section.intensity < .58;
  drum(phrase, 36, wall ? [0, 2, 6, 8, 10, 14] : sparse ? [0, 10] : [0, 7, 8, 14], wall ? 104 : 86);
  drum(phrase, 38, sparse ? [12] : [4, 12], wall ? 106 : 93);
  const cymbal = wall ? 51 : 42;
  drum(phrase, cymbal, sparse ? [0, 4, 8, 12] : [0, 2, 4, 6, 8, 10, 12, 14], wall ? 75 : 57);
  if (wall && (bar - section.startBar) % 2 === 0) add(0, 49, 480, 102);
  if (isBoundary(phrase) && !sparse) {
    drum(phrase, 45, [13, 14, 15], 87, 75);
    if (wall) add(11, 38, 61, 82);
  }
}

function shoegazeBass(phrase: Phrase) {
  const { add, section, bar, spec } = phrase;
  const { root, fifth } = bassPitches(phrase);
  const wall = section.intensity > .84 && spec.density >= .55;
  if (wall) {
    const steps = [0, 2, 4, 6, 8, 10, 12, 14];
    steps.forEach((step, index) => add(step, index === 6 ? fifth : root, 217, index % 2 ? 85 : 98));
  } else {
    add(0, root, 1150, 82);
    add(bar % 2 ? 12 : 10, bar % 2 ? root + 12 : fifth, 440, 75);
  }
}

function shoegazeClean(phrase: Phrase) {
  const voicing = phrase.guitar().slice(-4);
  const { bar, section, spec } = phrase;
  const wall = section.intensity > .84 && spec.density >= .55;
  if (wall) {
    strike(phrase, 0, voicing, 670, 93, .1);
    strike(phrase, 6, voicing, 496, 84, .08);
    strike(phrase, 11, voicing, 511, 81, .11);
  } else {
    strike(phrase, 0, voicing.slice(0, 2), 890, 71, .1);
    strike(phrase, bar % 2 ? 10 : 8, voicing.slice(-2), 600, 67, .1);
  }
}

function shoegazeFuzz(phrase: Phrase) {
  const { chord, pitch, section } = phrase;
  const root = pitch(chord.root, 46, 40, 54);
  const fifth = pitch(chord.root + fifthInterval(chord), root + 7, root, root + 14);
  const high = phrase.guitar().at(-1)!;
  const wall = section.intensity > .84;
  strike(phrase, wall ? 0 : 1, [root, fifth, root + 12, high], wall ? 1790 : 1540, wall ? 101 : 78, wall ? .08 : .18);
}

function shoegazeLead(phrase: Phrase) {
  const { add, section, bar } = phrase;
  if (section.intensity < .55) return;
  const local = bar - section.startBar;
  add(local % 2 ? 3 : 0, chordTone(phrase, local % 2 ? 0 : 2, 77), local % 2 ? 1040 : 1290, 79);
  if (isBoundary(phrase)) add(12, chordTone(phrase, 1, 75), 420, 69);
}

function jazzKit(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const strong = section.intensity > .84;
  drum(phrase, 51, bar % 2 ? [0, 4, 6, 8, 12, 14] : [0, 4, 6, 8, 12], strong ? 71 : 60, 78);
  drum(phrase, 44, [4, 12], 47, 44);
  add(0, 36, 61, 52);
  if (strong) add(8, 36, 56, 45);
  add(4.15, 38, 60, 56);
  if (bar % 2) add(10, 38, 54, 44);
  if (isBoundary(phrase)) {
    add(13.4, 38, 60, 67);
    add(15, 38, 65, 52);
  }
}

function jazzBass(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const { root, fifth, third, next } = bassPitches(phrase);
  if (section.intensity < .52) {
    add(0, root, 835, 85);
    add(8, fifth, 780, 77);
    return;
  }
  const approach = next + (fifth < next ? -1 : 1);
  const walk = bar % 2 ? [root, fifth, third, approach] : [root, third, fifth, approach];
  walk.forEach((pitch, index) => add(index * 4, pitch, index === 3 ? 368 : 427, index === 0 ? 90 : index === 2 ? 85 : 80));
}

function jazzPiano(phrase: Phrase) {
  const { chord, pitch, bar, add, section } = phrase;
  const local = (bar - section.startBar) % 4;
  const root = pitch(chord.root, 49, 44, 56);
  const third = chord.intervals[1] ?? 4;
  const seventh = chord.intervals.find(interval => interval === 10 || interval === 11) ?? fifthInterval(chord);
  const shell = [pitch(chord.root + third, 54, 48, 62), pitch(chord.root + seventh, 59, 50, 65)];
  if (section.intensity < .55) {
    add(0, root, 820, 69);
    strike(phrase, 6, shell, 520, 72);
  } else {
    const timing = local % 2 ? [2, 7, 13] : [0, 6, 11];
    timing.forEach((step, index) => strike(phrase, step, shell, index % 2 ? 236 : 338, 77 - index * 7));
  }
  const head: [number, number, number][][] = [
    [[2, 2, 300], [6, 1, 310], [10, 0, 430]],
    [[3, 1, 250], [7, 3, 390], [13, 2, 240]],
    [[0, 2, 460], [9, 1, 580]],
    [[4, 1, 410], [11, 0, 525]],
  ];
  for (const [step, voice, length] of head[local]) {
    add(step, chordTone(phrase, voice, section.intensity > .84 ? 74 : 70, 64, 84), length, section.intensity > .84 ? 91 : 82);
  }
}

function neoSoulKit(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const dense = section.intensity > .8;
  const odd = (bar - section.startBar) % 2 === 1;
  drum(phrase, 36, odd ? [0, 4.9, 10.8, 14.2] : [0, 3.15, 7.1, 11.25], dense ? 94 : 83);
  drum(phrase, 38, [4.23, 12.27], dense ? 86 : 78);
  drum(phrase, 42, dense ? [0, 2, 3, 5, 6, 9, 10, 11, 13, 14] : [0, 3, 6, 9, 11, 14], 53, 43);
  if (odd) add(10.65, 38, 55, 42);
  if (dense && isBoundary(phrase)) add(15.1, 46, 93, 60);
}

function neoSoulBass(phrase: Phrase) {
  const { root, fifth, third, next } = bassPitches(phrase);
  const { add, section, bar } = phrase;
  const odd = (bar - section.startBar) % 2 === 1;
  const line = odd
    ? [[0, root, 465, 94], [4.9, root + 12, 150, 79], [8.15, fifth, 268, 83], [10.8, root, 326, 90], [14.2, next, 157, 72]]
    : [[0, root, 320, 94], [3.15, root, 136, 86], [6.1, third, 195, 77], [7.1, fifth, 300, 82], [11.25, root + 12, 191, 86], [14.7, next, 121, 71]];
  line.forEach(([step, pitch, length, velocity], index) => {
    if (section.intensity < .45 && index > 3) return;
    add(step, pitch, length, velocity);
  });
}

function neoSoulKeys(phrase: Phrase) {
  const { chord, pitch, section, bar } = phrase;
  const third = chord.intervals[1] ?? 4;
  const seventh = chord.intervals.find(interval => interval === 10 || interval === 11) ?? fifthInterval(chord);
  const color = chord.intervals.find(interval => interval > 12) ?? third;
  const low = pitch(chord.root + third, 55, 49, 61);
  const middle = pitch(chord.root + seventh, 62, 56, 68);
  const top = pitch(chord.root + color, 69, 63, 75);
  const fifth = pitch(chord.root + fifthInterval(chord), 67, 62, 74);
  const voices = [...new Set([low, middle, top, fifth])].sort((a, b) => a - b);
  const local = (bar - section.startBar) % 4;
  const comp = local % 2 ? [0.2, 5.05, 9.2, 13.15] : [1.15, 6.25, 10, 14];
  comp.forEach((step, index) => strike(phrase, step, index === 3 && section.intensity < .72 ? voices.slice(1) : voices,
    index % 2 ? 190 : 380, index === 0 ? 83 : 73, index === 0 ? .045 : .02));
}

function neoSoulResponse(phrase: Phrase) {
  const { add, bar, section } = phrase;
  const local = (bar - section.startBar) % 4;
  if (local % 2 === 0) return;
  add(7.4, chordTone(phrase, 1, 67, 61, 74), 135, 70);
  add(12.15, chordTone(phrase, 3, 72, 65, 78), local === 3 ? 274 : 162, 66);
  if (section.intensity > .8 && local === 3) add(15, chordTone(phrase, 0, 70, 64, 77), 96, 63);
}

const signatures: Readonly<Record<string, Signature>> = {
  dreamy_post_punk_v1: {
    groove: 'straight-rock', bassMode: 'driving', harmonyPattern: 'arpeggio',
    patterns: { drums: postPunkDrums, bass: postPunkBass, 'clean-guitar': postPunkGuitar, lead: postPunkLead },
  },
  dream_pop: {
    groove: 'half-time', bassMode: 'sparse', harmonyPattern: 'arpeggio',
    patterns: { drums: dreamPopDrums, bass: dreamPopBass, 'clean-guitar': dreamPopGuitar, lead: dreamPopLead, texture: dreamPopTexture },
  },
  shoegaze: {
    groove: 'straight-rock', bassMode: 'driving', harmonyPattern: 'strum',
    patterns: { drums: shoegazeDrums, bass: shoegazeBass, 'clean-guitar': shoegazeClean, 'fuzz-guitar': shoegazeFuzz, lead: shoegazeLead },
  },
  jazz_trio: {
    groove: 'brush-swing', bassMode: 'walking', harmonyPattern: 'comping',
    patterns: { drums: jazzKit, bass: jazzBass, harmony: jazzPiano },
  },
  neo_soul: {
    groove: 'funk', bassMode: 'syncopated', harmonyPattern: 'syncopated',
    patterns: { drums: neoSoulKit, bass: neoSoulBass, harmony: neoSoulKeys, counter: neoSoulResponse },
  },
};

export function composeSignaturePhrase(phrase: Phrase) {
  const { spec, part, variant } = phrase;
  const signature = signatures[spec.recipeId];
  const pattern = signature?.patterns[part.role];
  if (!pattern) return false;
  if (part.role === 'drums' && spec.groove !== signature.groove) return false;
  if (part.role === 'bass' && (spec.bassMode !== signature.bassMode || variant % 3 !== 0)) return false;
  if (['clean-guitar', 'fuzz-guitar', 'harmony', 'texture'].includes(part.role) && spec.harmonyPattern !== signature.harmonyPattern) return false;
  pattern(phrase);
  return true;
}
