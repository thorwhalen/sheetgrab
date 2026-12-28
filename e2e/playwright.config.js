import { defineConfig } from '@playwright/test';
const PORT = process.env.PORT ?? '5399';
const phone = { viewport: { width: 390, height: 664 }, hasTouch: true, baseURL: `http://localhost:${PORT}` };
export default defineConfig({
  testDir: '.',
  workers: 1,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', isMobile: true, ...phone } },
    { name: 'webkit', use: { browserName: 'webkit', isMobile: true, ...phone } },
    // Firefox emulates no phone: only what does not need one, and what is tagged for it.
    { name: 'firefox', grep: /@firefox|Back, where(?!.*swipe)/, use: { browserName: 'firefox', ...phone } },
  ],
  webServer: { command: 'node serve.mjs', port: Number(PORT), reuseExistingServer: true },
});
