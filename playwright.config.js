import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.js',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 20000 },
  use: {
    baseURL: 'http://127.0.0.1:4187',
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'chromium', use: {browserName:'chromium', channel:'chromium', launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}} },
    { name: 'webkit', use: {browserName:'webkit'} }
  ],
  webServer: [{
    command: 'npm run dev -- --host 127.0.0.1 --port 4187 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4187',
    reuseExistingServer: !process.env.CI
  }, {
    command: 'npm run multiplayer',
    url: 'http://127.0.0.1:4190/health',
    reuseExistingServer: !process.env.CI
  }]
})
