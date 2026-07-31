import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
dotenv.config();

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  expect: {
    toHaveScreenshot: {
      maxDiffPixels: Number(process.env.VISUAL_MAX_DIFF_PIXELS || 50),
      maxDiffPixelRatio: Number(process.env.VISUAL_THRESHOLD_RATIO || 0.001),
      threshold: 0.1,
      animations: 'disabled',
    },
  },
  use: {
    baseURL: process.env.WP_BASE_URL || 'http://localhost',
    httpCredentials: process.env.HTTP_AUTH_USER?.trim() ? {
      username: process.env.HTTP_AUTH_USER.trim(),
      password: process.env.HTTP_AUTH_PASSWORD?.trim() || '',
    } : undefined,
    headless: true,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'Desktop Chrome',
      testMatch: /desktop\/.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'Mobile Chrome',
      testMatch: /mobile\/.*\.spec\.ts/,
      use: { ...devices['Pixel 5'] },
    },
  ],
});
