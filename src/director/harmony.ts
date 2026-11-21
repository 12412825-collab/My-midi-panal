import { BAR } from '../project/model';
import type { Note } from '../project/model';
import type { Mode } from './types';
import { parseChord, pitchClass } from './validation.mjs';

export const scaleIntervals: Record<Mode, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
const sharps = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const flats = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const mod12 = (value: number) => (value % 12 + 12) % 12;
export const spell = (value: number, flat = false) => (flat ? flats : sharps)[mod12(value)];

export function diatonicChord(key: string, mode: Mode, degree: number): string {
  const scale = scaleIntervals[mode];
  const step = (n: number) => scale[n % 7] + 12 * Math.floor(n / 7);
  const root = pitchClass(key) + step(degree);
  const third = step(degree + 2) - step(degree);
  const fifth = step(degree + 4) - step(degree);
  return spell(root, /b|^F$/.test(key)) + (fifth === 6 ? 'dim' : third === 3 ? 'm' : '');
}

export function transposeChord(chord: string, delta: number, key: string): string {
  if (!delta) return chord;
  return chord.replace(/[A-G][#b]?/g, root => spell(pitchClass(root) + delta, /b|^F$/.test(key)));
}

export function romanChord(value: string, key: string, mode: Mode): string {
  const token = /^([b#]?)(vii|iii|vi|iv|ii|v|i)(maj7|m7b5|dim7|dim|sus4|sus2|add9|m7|m9|9|7)?$/i.exec(value);
  if (!token) throw new Error('无法识别和弦级数 ' + value);
  const roots = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'];
  const degree = roots.indexOf(token[2].toLowerCase());
  const offset = token[1] === 'b' ? -1 : token[1] === '#' ? 1 : 0;
  const base = spell(pitchClass(key) + scaleIntervals[offset ? 'major' : mode][degree] + offset,
    key.includes('b') || key === 'F' || token[1] === 'b');
  const minor = token[2] === token[2].toLowerCase();
  const tail = token[3]?.toLowerCase() || '';
  const chord = base + (minor && ['', '7', '9'].includes(tail) ? 'm' : '') + tail;
  parseChord(chord);
  return chord;
}

export function chordSequence(text: string, key: string, mode: Mode): string[] {
  const symbols = text.trim().replaceAll('♯', '#').replaceAll('♭', 'b').split(/[\s,，、|;；–—→-]+/u).filter(Boolean);
  if (!symbols.length || symbols.length > 64) throw new Error('请提供 1–64 个和弦，每小节一个和弦');
  return symbols.map(token => {
    if (/^[b#]?[iv]+(?:maj7|m7b5|dim7|dim|sus4|sus2|add9|m7|m9|9|7)?$/i.test(token)) {
      return romanChord(token, key, mode);
    }
    const symbol = token[0].toUpperCase() + token.slice(1);
    parseChord(symbol);
    return symbol;
  });
}

export interface MelodyAnalysis {
  noteCount: number;
  bars: number;
  range: [number, number] | null;
  keys: { key: string; mode: Mode; score: number }[];
  alternatives: { label: string; reason: string; chords: string[] }[];
}

export function analyzeMelody(notes: readonly Note[]): MelodyAnalysis {
  if (!notes.length) return { noteCount: 0, bars: 0, range: null, keys: [], alternatives: [] };
  const counts = new Array<number>(12).fill(0);
  const accents = new Array<number>(12).fill(0);
  let end = 0, low = 127, high = 0;
  let last = notes[0];
  for (const note of notes) {
    const pc = mod12(note.pitch);
    const weight = Math.min(BAR, note.duration) * (.7 + note.velocity / 256);
    counts[pc] += weight;
    if (note.start % BAR < 110) accents[pc] += weight;
    if (note.start >= last.start) last = note;
    low = Math.min(low, note.pitch);
    high = Math.max(high, note.pitch);
    end = Math.max(end, note.start + note.duration);
  }
  const sum = counts.reduce((acc, v) => acc + v, 0) || 1;
  const keys: MelodyAnalysis['keys'] = [];
  for (const [mode, scale] of Object.entries(scaleIntervals) as [Mode, readonly number[]][]) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const coverage = scale.reduce((acc, interval) => acc + counts[mod12(tonic + interval)], 0) / sum;
      const fifth = counts[mod12(tonic + 7)] / sum;
      const tonicWeight = (counts[tonic] + accents[tonic] * .45) / sum;
      const ending = mod12(last.pitch) === tonic ? .06 : 0;
      const score = Math.round((coverage * .82 + fifth * .06 + tonicWeight * .15 + ending) * 1000) / 1000;
      keys.push({ key: spell(tonic), mode, score });
    }
  }
  keys.sort((a, b) => b.score - a.score);
  const { key, mode } = keys[0];
  const bars = Math.min(64, Math.ceil(end / BAR));
  const choices = [0, 1, 2, 3, 4, 5, 6].map(degree => diatonicChord(key, mode, degree));
  const parsed = choices.map(parseChord);
  const fit = Array.from({ length: bars }, (_, bar) => {
    const barWeight = Array<number>(12).fill(0);
    for (const note of notes) {
      const overlap = Math.min((bar + 1) * BAR, note.start + note.duration) - Math.max(bar * BAR, note.start);
      if (overlap > 0) barWeight[mod12(note.pitch)] += overlap * (.6 + note.velocity / 254);
    }
    let best = -1, result = choices[0];
    parsed.forEach((chord, index) => {
      const score = chord.intervals.reduce((acc, interval) => acc + (interval === 0 ? 1.1 : 1) * barWeight[mod12(chord.root + interval)], 0);
      if (score > best) { best = score; result = choices[index]; }
    });
    return result;
  });
  return {
    noteCount: notes.length, bars, range: [low, high], keys: keys.slice(0, 4),
    alternatives: [
      { label: '贴合旋律', reason: '按小节重视长音与较强的音，选择覆盖度较高的和弦。', chords: fit },
      { label: '稳定走向', reason: '主和弦出发，经过平行关系和弦回到属区。', chords: [0, 5, 3, 4].map(degree => choices[degree]) },
      { label: '舒展走向', reason: '先进入下属区，再以第六级改变色彩。', chords: [0, 3, 5, 4].map(degree => choices[degree]) },
    ],
  };
}
