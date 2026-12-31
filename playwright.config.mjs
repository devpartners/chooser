import { defineConfig, devices } from '@playwright/test';

const PORT = 4281;
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // Most of a battle test is waiting for the clock, so these overlap well.
  workers: process.env.CI ? 4 : 8,
  timeout: 90_000,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
  ],
  webServer: { command: `PORT=${PORT} node dev/server.mjs`, port: PORT, reuseExistingServer: false },
});
