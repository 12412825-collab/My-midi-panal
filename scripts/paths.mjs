import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultApp = fileURLToPath(new URL('..', import.meta.url));

export function studioPaths(appRoot = defaultApp) {
  const app = path.resolve(appRoot);
  const besideApp = path.basename(app).toLowerCase() === 'app' ? path.dirname(app) : path.join(app, '.studio-data');
  const root = path.resolve(process.env.STUDIO_ROOT || besideApp);
  const data = path.resolve(process.env.STUDIO_DATA_ROOT || root);
  return {
    root, data, app,
    assets: path.join(root, 'assets'),
    projects: path.join(data, 'projects'),
    exports: path.join(data, 'exports'),
    caches: path.join(root, 'caches'),
    logs: path.join(data, 'logs'),
    backups: path.join(data, 'backups'),
    tools: path.join(root, 'tools'),
  };
}

export function studioBuildPath(appRoot = defaultApp) {
  return path.resolve(appRoot, process.env.STUDIO_BUILD_DIR || 'dist');
}

export function studioPort(args = process.argv.slice(2), fallback = 17626) {
  const index = args.indexOf('--port');
  const port = Number(index >= 0 ? args[index + 1] : process.env.STUDIO_PORT || fallback);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid Studio port');
  return port;
}
