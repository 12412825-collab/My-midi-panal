import type { Project } from '../src/project/model';
import type { ProjectSnapshot } from '../src/project/storage';
import type { StudioRepository } from './storage.mjs';

export function previewStudioPatch(snapshot: ProjectSnapshot, id: string, patch: unknown): {
  projectId: string;
  baseRevision: number;
  changes: { project: Record<string, unknown>; tracks: unknown[] };
  project: Project;
};
export function runStudioControl(repository: StudioRepository, args: readonly string[]): Promise<unknown>;
