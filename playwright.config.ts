import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { studioPaths } from './scripts/paths.mjs';

const production = process.env.MIDI_SKETCH_TEST_BUILD === '1';
const url = 'http://127.0.0.1:17627';
const { root } = studioPaths();
const run = process.env.MIDI_SKETCH_PLAYWRIGHT_RUN ?? path.join(root, 'caches', 'test', 'playwright-' + randomUUID());
process.env.MIDI_SKETCH_PLAYWRIGHT_RUN = run;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 40_000,
  expect: { timeout: 7000 },
  outputDir: path.join(run, 'artifacts'),
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: path.join(run, 'report') }],
  ],
  use: {
    baseURL: url,
    channel: 'msedge',
    headless: true,
    viewport: { width: 1366, height: 768 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: production ? 'node scripts/serve.mjs --port 17627' : 'npm run dev -- --port 17627',
    env: { STUDIO_ROOT: root, STUDIO_DATA_ROOT: run },
    url,
    reuseExistingServer: false,
    timeout: 40_000,
  },
});
