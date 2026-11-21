import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Project } from '../src/project/model';
import type { ProjectOperation, ProjectRevision, ProjectSnapshot, StudioExportKind, StudioExportResult } from '../src/project/storage';

export interface StudioStorageConfig { root: string; data?: string; projects: string; exports: string; origin?: string }
export interface StudioRepository {
  get(id: string): Promise<ProjectSnapshot | undefined>;
  getRevision(id: string): Promise<number | undefined>;
  list(): Promise<ProjectSnapshot[]>;
  getActive(): Promise<ProjectSnapshot | undefined>;
  setActive(id: string): Promise<void>;
  save(id: string, baseRevision: number, value: Project, options?: {
    operation?: ProjectOperation; restoredFrom?: number; allowUnlock?: boolean;
  }): Promise<ProjectSnapshot>;
  history(id: string): Promise<ProjectRevision[]>;
  restore(id: string, baseRevision: number, revision: number, operation?: ProjectOperation): Promise<ProjectSnapshot>;
  exportFile(name: string, kind: StudioExportKind, bytes: Uint8Array): Promise<StudioExportResult>;
}
export class StudioStorageError extends Error {
  constructor(status: number, message: string, details?: Record<string, unknown>);
  status: number;
  details?: Record<string, unknown>;
}
export function createStudioRepository(config: StudioStorageConfig): StudioRepository;
export function checkLockedTracks(previous: Project, next: Project, allowUnlock?: boolean): void;
export function createStorageHandler(config: StudioStorageConfig): (request: IncomingMessage, response: ServerResponse) => Promise<boolean>;
