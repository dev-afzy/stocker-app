import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',

  // Base URL for all tests
  baseURL: 'http://localhost:5173',

  // Single worker to prevent race conditions
  workers: 1,

  // Timeout per test (30 seconds)
  timeout: 30000,

  // Global timeout for the entire test suite
  globalTimeout: 30 * 60 * 1000,

  // Reporter
  reporter: [
    ['html'],
    ['list'],
  ],

  // Web server configuration
  webServer: {
    command: 'npm run dev:client',
    port: 5173,
    reuseExistingServer: true,
    timeout: 120000,
  },

  use: {
    // Browser options
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  // Browser configurations
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
