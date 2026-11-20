import { defineConfig } from '@playwright/test';

const production = process.env.MIDI_SKETCH_TEST_BUILD === '1';
const url = production ? 'http://127.0.0.1:17626' : 'http://127.0.0.1:17627';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 40_000,
  expect: { timeout: 7000 },
  use: {
    baseURL: url,
    channel: 'msedge',
    headless: true,
    viewport: { width: 1366, height: 768 },
    trace: 'retain-on-failure',
  },
  webServer: production ? undefined : {
    command: 'npm run dev -- --port 17627',
    url,
    reuseExistingServer: false,
    timeout: 40_000,
  },
});
