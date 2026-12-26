import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.mjs',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list', { printSteps: true }]],
  use: {
    baseURL: process.env.TRACEABILITY_E2E_URL,
    browserName: 'chromium',
    channel: process.env.TRACEABILITY_E2E_CHANNEL || undefined,
    locale: 'en-US',
    timezoneId: 'UTC',
  },
})
