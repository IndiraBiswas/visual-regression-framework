// tests/desktop/wp.visual-diff.spec.ts
import { test, expect, Page, BrowserContextOptions } from '@playwright/test';
import { DynamicWordPressPage, loadUrlDataset } from '../pages/DynamicWordPressPage';

// Load dataset (prefers test-data/wp-urls.csv if present, otherwise test-data/wp-urls.json)
const urlDataset = loadUrlDataset();

async function matchingContextOptions(page: Page): Promise<BrowserContextOptions> {
  const viewport = page.viewportSize() || { width: 1280, height: 720 };
  const browserState = await page.evaluate(() => ({
    userAgent: navigator.userAgent,
    deviceScaleFactor: window.devicePixelRatio,
    hasTouch: navigator.maxTouchPoints > 0,
    isMobile: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent),
  }));

  return {
    viewport,
    userAgent: browserState.userAgent,
    deviceScaleFactor: browserState.deviceScaleFactor,
    hasTouch: browserState.hasTouch,
    isMobile: browserState.isMobile,
  };
}

test.describe('Desktop Visual Regression: Dev vs. Live UI Matching', () => {
  for (const item of urlDataset) {
    test(`[Desktop] should visually match UI for ${item.name} (${item.path})`, async ({ page, browser }) => {
      const mode = process.env.VISUAL_MODE || 'baseline';
      const wpPage = new DynamicWordPressPage(page, item);

      if (mode === 'dual-context' && item.liveUrl && item.devUrl) {
        // Mode B: Direct simultaneous dual-context comparison inside a single test run
        const liveContext = await browser.newContext({
          ...(await matchingContextOptions(page)),
          httpCredentials: process.env.HTTP_AUTH_USER?.trim() ? {
            username: process.env.HTTP_AUTH_USER.trim(),
            password: process.env.HTTP_AUTH_PASSWORD?.trim() || '',
          } : undefined,
        });
        const livePage = await liveContext.newPage();
        const liveWpPage = new DynamicWordPressPage(livePage, item);

        try {
          await liveWpPage.gotoUrl(item.liveUrl);
          await liveWpPage.waitForNetworkIdle();

          const isUpdating = test.info().config.updateSnapshots === 'all' || test.info().config.updateSnapshots === 'changed';

          if (isUpdating) {
            // When updating snapshots, we must capture the Live site (livePage) and save IT as the baseline on disk!
            await expect(livePage).toHaveScreenshot(`${item.id}-desktop-live-match.png`, {
              fullPage: true,
              animations: 'disabled',
              mask: liveWpPage.unstableLocators(),
              maxDiffPixels: Number(process.env.VISUAL_MAX_DIFF_PIXELS || 50),
              maxDiffPixelRatio: Number(process.env.VISUAL_THRESHOLD_RATIO || 0.001),
              threshold: 0.1,
            });
          } else {
            // Navigate our primary Dev page to the development URL
            await wpPage.gotoUrl(item.devUrl);
            await wpPage.waitForNetworkIdle();

            // Run DOM & Computed Style/Layout Verification Check (font-family, table spacing, border lines)
            const discrepancies = await wpPage.verifyDomAndStyleConsistency(livePage, test.info().outputDir);
            const allDiscrepancies = [...discrepancies.fontMismatches, ...discrepancies.spacingMismatches, ...discrepancies.missingLines];
            if (allDiscrepancies.length > 0) {
              console.warn(`[DOM/Style Discrepancy Caught on ${item.id}]:\n` + allDiscrepancies.join('\n'));
            }

            // Match the Dev page UI directly against the Live golden baseline stored on disk
            await expect(page).toHaveScreenshot(`${item.id}-desktop-live-match.png`, {
              fullPage: true,
              animations: 'disabled',
              mask: wpPage.unstableLocators(),
              maxDiffPixels: Number(process.env.VISUAL_MAX_DIFF_PIXELS || 50),
              maxDiffPixelRatio: Number(process.env.VISUAL_THRESHOLD_RATIO || 0.001),
              threshold: 0.1,
            });
          }
        } finally {
          await liveContext.close();
        }
      } else {
        // Mode A: Standard CI/CD baseline workflow using baseURL or explicit Dev path
        await wpPage.goto();
        await wpPage.waitForNetworkIdle();

        await expect(page).toHaveScreenshot(`${item.id}-desktop.png`, {
          fullPage: true,
          animations: 'disabled',
          mask: wpPage.unstableLocators(),
          maxDiffPixels: Number(process.env.VISUAL_MAX_DIFF_PIXELS || 100),
          threshold: Number(process.env.VISUAL_THRESHOLD_RATIO || 0.1),
        });
      }
    });
  }
});
