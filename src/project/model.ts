import type { DirectorState } from '../director/types';
import type { TrackEffects } from './instrument-presets';

export const PPQ = 480;
export const BAR = PPQ * 4;
export const MIN_BPM = 20;
export const MAX_BPM = 300;
export const MAX_TICK = 0x0fffffff;

export const instruments = ["grand", "electric", "pad", "soft", "bass", "lead", "drums"] as const;
export type Instrument = typeof instruments[number];
export type AccompanimentStyle = "chill" | "funk" | "pop";

export interface Note {
  id: string;
  pitch: number;
  start: number;
  duration: number;
  velocity: number;
}

export interface Track {
  id: string;
  name: string;
  instrument: Instrument;
  color: string;
  notes: Note[];
  volume: number;
  pan: number;
  reverb: number;
  muted: boolean;
  solo: boolean;
  locked?: boolean;
  role?: string;
  preset?: string;
  effects?: TrackEffects;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  updatedAt: number;
  bpm: number;
  masterVolume: number;
  loop: { enabled: boolean; start: number; end: number };
  tracks: Track[];
  director?: DirectorState;
}

const colors = ["#A7DB9A", "#A69CE7", "#E5AA7B", "#7ECDD0", "#DA9CB4", "#CBD489"];
const defaultInstruments = ["grand", "electric", "bass", "drums"] as const;
const instrumentNames: Record<Instrument, string> = {
  grand: "三角钢琴", electric: "电钢琴", pad: "暖色铺底",
  soft: "柔和合成器", bass: "贝斯", lead: "合成主音", drums: "基础鼓组"
};

export function createTrack(index: number, instrument: Instrument = defaultInstruments[index % defaultInstruments.length]): Track {
  return {
    id: crypto.randomUUID(), name: instrumentNames[instrument], instrument,
    color: colors[index % colors.length], notes: [], volume: 0.78,
    pan: 0, reverb: instrument === "drums" || instrument === "bass" ? 0.05 : 0.16,
    muted: false, solo: false,
  };
}

export function createProject(name = "未命名工程"): Project {
  return {
    version: 1, id: crypto.randomUUID(), name, updatedAt: Date.now(), bpm: 110, masterVolume: 0.8,
    loop: { enabled: false, start: 0, end: BAR * 4 },
    tracks: Array.from({ length: 4 }, (_, index) => createTrack(index)),
  };
}

export function projectEnd(project: Project): number {
  let end = BAR;
  for (const track of project.tracks) {
    for (const note of track.notes) end = Math.max(end, note.start + note.duration);
  }
  return Math.min(MAX_TICK, Math.ceil(end / BAR) * BAR);
}

export function tickToSeconds(tick: number, bpm: number): number {
  return tick * 60 / (bpm * PPQ);
}

export function secondsToTick(seconds: number, bpm: number): number {
  return Math.round(seconds * bpm * PPQ / 60);
}

export function quantizeNotes(notes: readonly Note[], division: 4 | 8 | 16): Note[] {
  const grid = BAR / division;
  return notes.map((note) => ({
    ...note,
    start: Math.min(MAX_TICK - note.duration, Math.round(note.start / grid) * grid),
  }));
}

interface Style {
  name: string;
  tempo: number;
  bass: Instrument;
  harmony: Instrument;
  chords: readonly (readonly number[])[];
  roots: readonly number[];
  bassSteps: readonly number[];
  kickSteps: readonly number[];
  hatSteps: readonly number[];
  melody: readonly (readonly number[])[];
}

const styles: Record<AccompanimentStyle, Style> = {
  chill: {
    name: "Midnight Letters", tempo: 84, bass: "bass", harmony: "electric",
    chords: [[57,60,64,67], [55,60,64,71], [55,59,62,65], [53,57,60,64]],
    roots: [45, 36, 43, 41], bassSteps: [0, 7, 10], kickSteps: [0, 10], hatSteps: [0, 2, 4, 6, 8, 10, 12, 14],
    melody: [[72, 71, 67], [69, 67, 64], [67, 65, 62], [64, 67, 69]],
  },
  funk: {
    name: "Pocket Relay", tempo: 108, bass: "bass", harmony: "electric",
    chords: [[55,59,62,64], [55,59,62,64], [57,61,64,67], [57,60,62,66]],
    roots: [40, 40, 45, 38], bassSteps: [0, 3, 6, 8, 11, 14], kickSteps: [0, 3, 8, 10, 14],
    hatSteps: [0, 2, 3, 4, 6, 8, 10, 11, 12, 14, 15],
    melody: [[64, 67, 71], [74, 71, 67], [69, 73, 76], [74, 72, 69]],
  },
  pop: {
    name: "Open Windows", tempo: 116, bass: "bass", harmony: "pad",
    chords: [[55,60,64,67], [55,59,62,67], [57,60,64,69], [53,57,60,65]],
    roots: [36, 43, 45, 41], bassSteps: [0, 4, 8, 12], kickSteps: [0, 8, 10], hatSteps: [0, 2, 4, 6, 8, 10, 12, 14],
    melody: [[76, 79, 76], [74, 71, 67], [72, 76, 81], [79, 77, 72]],
  },
};

function noteAt(pitch: number, start: number, duration: number, velocity: number): Note {
  return { id: crypto.randomUUID(), pitch, start, duration, velocity };
}

export function addAccompaniment(project: Project, name: AccompanimentStyle): Project {
  const style = styles[name];
  const accompaniment: { instrument: Instrument; name: string; volume: number; notes: Note[] }[] = [
    { instrument: style.harmony, name: "和声", volume: 0.51, notes: [] },
    { instrument: style.bass, name: "贝斯伴奏", volume: 0.67, notes: [] },
    { instrument: "drums", name: "节奏鼓组", volume: 0.57, notes: [] },
  ];
  const [harmony, bass, drums] = accompaniment;
  const sixteenth = PPQ / 4;
  style.chords.forEach((chord, bar) => {
    const offset = bar * BAR;
    const at = (step: number) => offset + step * sixteenth;
    const stabs = name === "funk" ? [0, 3, 7, 10, 14] : name === "chill" ? [0, 8] : [0];
    stabs.forEach((step, i) => {
      chord.forEach((pitch, j) => {
        const strum = name === "chill" ? j * 6 : 0;
        const duration = name === "funk" ? sixteenth * (i % 2 === 0 ? 1.5 : 0.7) : sixteenth * (name === "pop" ? 15 : 6);
        harmony.notes.push(noteAt(pitch, at(step) + strum, Math.round(duration), 66 + j * 3 - i * 2));
      });
    });
    style.bassSteps.forEach((step, i) => {
      const root = style.roots[bar];
      const pitch = i % 3 === 1 ? root + (name === "funk" ? 12 : 7) : root;
      const length = name === "funk" ? 92 : name === "chill" ? 240 : 360;
      bass.notes.push(noteAt(pitch, at(step), length, i % 2 ? 76 : 90));
    });
    style.kickSteps.forEach((step, i) => drums.notes.push(noteAt(36, at(step), 90, i ? 92 : 108)));
    [4, 12].forEach((step) => drums.notes.push(noteAt(38, at(step), 90, name === "chill" ? 79 : 98)));
    style.hatSteps.forEach((step, i) => {
      const swing = name === "chill" && i % 2 === 1 ? 23 : 0;
      drums.notes.push(noteAt(step === 14 && name !== "chill" ? 46 : 42, at(step) + swing, 60, i % 2 ? 49 : 70));
    });
  });
  const tracks = project.tracks.slice();
  for (const part of accompaniment) {
    const match = tracks.findIndex((track) => track.instrument === part.instrument && track.notes.length === 0);
    const index = match < 0 ? tracks.length : match;
    tracks[index] = { ...(tracks[index] ?? createTrack(index, part.instrument)), ...part };
  }
  return { ...project, tracks };
}

export function createDemo(style: AccompanimentStyle = "chill"): Project {
  const definition = styles[style];
  const project = addAccompaniment(createProject(definition.name), style);
  project.bpm = definition.tempo;
  project.tracks[0] = {
    ...project.tracks[0], name: "钢琴主题",
    notes: definition.melody.flatMap((pitches, bar) => pitches.map((pitch, index) =>
      noteAt(pitch, bar * BAR + [120, 720, 1200][index], [340, 300, 620][index], [91, 78, 86][index]),
    )),
  };
  return project;
}

export function demoProject(): Project {
  return createDemo();
}
