import type { Project } from '../src/project/model';

export function pathId(value: unknown): string;
export function isWindowsDevice(value: string): boolean;
export function validateProject(value: unknown): Project;
export function decodeProject(value: string): Project;
export function encodeProject(project: Project): string;
