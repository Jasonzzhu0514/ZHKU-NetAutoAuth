import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './frontend/tests',
  fullyParallel: true,
  reporter: 'line',
  use: {
    channel: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? undefined
      : process.platform === 'win32' ? 'msedge' : 'chromium',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
    baseURL: 'http://127.0.0.1:1420',
  },
  webServer: {
    command: 'npm exec vite preview -- --host 127.0.0.1 --port 1420 --strictPort',
    url: 'http://127.0.0.1:1420',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
