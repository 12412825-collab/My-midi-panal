import type { TrackEffects } from '../project/instrument-presets';

export type DirectorRole = 'drums' | 'bass' | 'clean-guitar' | 'fuzz-guitar' | 'harmony' | 'lead' | 'texture' | 'counter';
export type Mode = 'major' | 'minor' | 'dorian' | 'mixolydian';
export type Groove = 'straight-rock' | 'four-on-floor' | 'half-time' | 'lofi' | 'shuffle' | 'brush-swing' | 'ambient' | 'cinematic' | 'funk';
export type HarmonyPattern = 'arpeggio' | 'strum' | 'comping' | 'sustain' | 'syncopated' | 'riff';
export type BassMode = 'driving' | 'sparse' | 'syncopated' | 'walking';
export type ArrangementId = 'build' | 'trio' | 'pulse' | 'arc' | 'solo' | 'veil' | 'wall' | 'pocket';

export interface DirectorPart {
  role: DirectorRole;
  name: string;
  preset: string;
  weight: number;
  mix: { gainDb: number; pan: number; reverb: number; effects: TrackEffects };
}

export interface Section {
  name: string;
  startBar: number;
  endBar: number;
  intensity: number;
  roles: DirectorRole[];
}

export interface StyleSpec {
  version: 1;
  recipeId: string;
  genre: string;
  subgenres: string[];
  moods: string[];
  energy: number;
  bpm: number;
  tempoRange: [number, number];
  meter: '4/4';
  key: string;
  mode: Mode;
  chords: string[];
  groove: Groove;
  swing: number;
  humanize: number;
  bassMode: BassMode;
  harmonyPattern: HarmonyPattern;
  density: number;
  bars: number;
  arrangement: ArrangementId;
  sections: Section[];
  parts: DirectorPart[];
  referenceAesthetic: string;
  constraints: { preserveUserMelody: boolean; lockedTrackIds: string[] };
  provenance: { explicit: string[]; inferred: string[]; warnings: string[] };
}

export interface StyleRecipe {
  id: string;
  label: string;
  aliases: string[];
  spec: Omit<StyleSpec, 'version' | 'recipeId' | 'sections' | 'constraints' | 'provenance'>;
}

export interface DirectorState {
  version: 1;
  prompt: string;
  spec: StyleSpec;
  seed: number;
  variant: number;
  generatedTrackIds: string[];
}

export interface GenerationOptions {
  prompt?: string;
  seed?: number;
  variant?: number;
  role?: DirectorRole;
  range?: { startBar: number; endBar: number };
  preserveMix?: boolean;
  leadTrackId?: string;
}
