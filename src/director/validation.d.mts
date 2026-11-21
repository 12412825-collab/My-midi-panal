import type { StyleSpec } from './types';

export function pitchClass(root: string): number;
export function parseChord(symbol: string): { root: number; bass: number; intervals: number[] };
export function validateStyleSpec(value: unknown): StyleSpec;
