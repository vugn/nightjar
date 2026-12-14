import { defineConfig } from '@playwright/test'

const dbUrl =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://nightjar:nightjar@127.0.0.1:5432/nightjar'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 3,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  webServer: [
    {
      command: 'npx tsx apps/worker/src/index.ts',
      env: {
        DATABASE_URL: dbUrl,
        NIGHTJAR_PG_SCHEMA: 'e2e_main',
        VOICE_MODE: 'off',
        HOST: '127.0.0.1',
        WORKER_PORT: '4198',
        PUBLIC_URL: '',
      },
      url: 'http://127.0.0.1:4198/health',
      reuseExistingServer: false,
    },
    {
      command: 'node apps/web/.next/standalone/apps/web/server.js',
      env: {
        DATABASE_URL: dbUrl,
        NIGHTJAR_PG_SCHEMA: 'e2e_main',
        VOICE_MODE: 'off',
        HOSTNAME: '127.0.0.1',
        PORT: '4197',
        PUBLIC_URL: '',
        REQUIRE_WORKER_HEARTBEAT: 'true',
      },
      url: 'http://127.0.0.1:4197/health',
      reuseExistingServer: false,
    },
  ],
  use: { baseURL: 'http://127.0.0.1:4197', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'Chromium', use: { browserName: 'chromium', viewport: { width: 1536, height: 1024 } } },
    { name: 'Firefox', use: { browserName: 'firefox', viewport: { width: 1280, height: 800 } } },
    {
      name: 'WebKit mobile',
      use: { browserName: 'webkit', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
})
