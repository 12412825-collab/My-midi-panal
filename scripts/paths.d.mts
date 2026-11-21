export interface StudioPaths {
  root: string;
  data: string;
  app: string;
  assets: string;
  projects: string;
  exports: string;
  caches: string;
  logs: string;
  backups: string;
  tools: string;
}
export function studioPaths(appRoot?: string): StudioPaths;
export function studioBuildPath(appRoot?: string): string;
export function studioPort(args?: string[], fallback?: number): number;
