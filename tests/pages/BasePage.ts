// tests/pages/BasePage.ts
import { Page, Locator } from '@playwright/test';

export abstract class BasePage {
  constructor(protected readonly page: Page) {}

  /**
   * Unique URL path segment for the page object.
   */
  abstract get path(): string;

  /**
   * Self-navigation method using the defined path getter.
   */
  async goto(): Promise<void> {
    await this.prepareCleanContext();
    await this.page.goto(this.path, { waitUntil: 'domcontentloaded' });
  }

  /**
   * Navigate directly to a specific absolute URL (e.g. Live or Dev URL from spreadsheet).
   */
  async gotoUrl(targetUrl: string): Promise<void> {
    await this.prepareCleanContext();
    await this.page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  }

  /**
   * Manager-provided wait utility to ensure fonts, images, and network requests settle.
   * Replaces hard sleeps (page.waitForTimeout) and automatically dismisses cookie banners.
   */
  async waitForNetworkIdle(): Promise<void> {
    await this.page.waitForLoadState('domcontentloaded');
    await this.installVisualStabilityStyles();
    await this.page.waitForLoadState('load').catch(() => {});
    await this.page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await this.dismissCookieBanner();
    await this.triggerLazyLoading();
    await this.expandInteractiveElements();
    await this.collapseGlobalNavigation();
    await this.waitForStableLayout();
  }

  /**
   * Starts every capture from an explicit clean cookie state.
   */
  async prepareCleanContext(): Promise<void> {
    await this.page.context().clearCookies().catch(() => {});
  }

  /**
   * Removes browser automation noise that can produce partial full-page captures.
   * Applied to both Live and Dev before screenshots, so the comparison stays fair.
   */
  async installVisualStabilityStyles(): Promise<void> {
    await this.page.addStyleTag({
      content: `
        html, body, *, *::before, *::after {
          scroll-behavior: auto !important;
        }
        html,
        body,
        #__next,
        .content-wrapper {
          height: auto !important;
          min-height: 100% !important;
          overflow: visible !important;
        }
        *, *::before, *::after {
          content-visibility: visible !important;
        }
        [role="tabpanel"],
        [aria-hidden="false"],
        [class*="accordion" i],
        [class*="collapse" i],
        [class*="tabpanel" i] {
          max-height: none !important;
          overflow: visible !important;
        }
      `,
    }).catch(() => {});
  }

  async forceScrollToTop(): Promise<void> {
    await this.page.evaluate(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }).catch(() => {});
    await this.page.waitForFunction(() => window.scrollX === 0 && window.scrollY === 0, { timeout: 5000 }).catch(() => {});
  }

  /**
   * Smoothly scrolls down the page to trigger lazy-loaded images, fonts, and client-side React hydration,
   * guaranteeing that every product section and image is fully loaded before capturing screenshots.
   */
  async triggerLazyLoading(): Promise<void> {
    // Wait for initial main content/headings to render
    await this.page.waitForSelector('h1, main, table, .product-title, body', { state: 'visible', timeout: 15000 }).catch(() => {});
    await this.page.evaluate(() => document.fonts.ready).catch(() => {});

    // Scroll until the document height stops growing so late lazy-loaded blocks are included.
    await this.page.evaluate(async () => {
      let previousHeight = 0;
      let stablePasses = 0;

      while (stablePasses < 2) {
        const totalHeight = Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight
        );

        for (let y = 0; y <= totalHeight; y += Math.max(500, Math.floor(window.innerHeight * 0.8))) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 120));
        }

        const nextHeight = Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight
        );

        stablePasses = nextHeight === previousHeight ? stablePasses + 1 : 0;
        previousHeight = nextHeight;
      }

      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }).catch(() => {});

    await this.page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    await this.forceScrollToTop();
    await this.waitForImagesToSettle();
  }

  /**
   * Automatically clicks and expands interactive accordions, tabs (like "Overview"), and dropdown specifications
   * (`aria-expanded="false"`) across both Dev and Live sites prior to capturing visual regression screenshots.
   */
  async expandInteractiveElements(): Promise<void> {
    await this.page.evaluate(async () => {
      const interactiveSelector = [
        'button[aria-expanded="false"]',
        '[role="tab"][aria-expanded="false"]',
        'summary',
        '[class*="Accordion_accordion--bordered__header" i]:not([class*="title" i]):not([class*="arrow" i]):not([class*="img" i])'
      ].join(',');

      const excludedRegionSelector = [
        'header',
        '[role="banner"]',
        'nav',
        '[role="navigation"]',
        'footer',
        '[role="contentinfo"]'
      ].join(',');

      const excludedNamePattern = /^(open|close)\s+navigation$|^menu$|^back$|search|change cookies/i;
      const accordionHeaders = Array.from(document.querySelectorAll(interactiveSelector))
        .filter((el) => {
          if (!(el instanceof HTMLElement)) return false;
          if (el.closest(excludedRegionSelector)) return false;
          if (el.parentElement?.closest('button')) return false;

          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;

          const label = [
            el.getAttribute('aria-label'),
            el.getAttribute('title'),
            el.textContent
          ].filter(Boolean).join(' ').trim();

          return !excludedNamePattern.test(label);
        });

      for (const el of accordionHeaders) {
        if (el instanceof HTMLElement) {
          const isExpanded = el.getAttribute('aria-expanded') === 'true';
          if (!isExpanded) {
            el.click();
            el.blur();
            await new Promise((r) => setTimeout(r, 400));
          }
        }
      }
    }).catch(() => {});
    await this.page.waitForTimeout(600); // Allow accordion expansion layout shift to finish
    await this.page.evaluate(() => {
      const expandedRegions = [
        '[role="tabpanel"]',
        '[aria-hidden="false"]',
        '[class*="accordion" i]',
        '[class*="collapse" i]',
        '[class*="tabpanel" i]'
      ].join(',');

      document.querySelectorAll(expandedRegions).forEach((el) => {
        if (el instanceof HTMLElement && !el.closest('header, [role="banner"], nav, [role="navigation"], footer, [role="contentinfo"]')) {
          el.style.maxHeight = 'none';
          el.style.overflow = 'visible';
        }
      });
    }).catch(() => {});
  }

  /**
   * Safety guard for mobile: content expansion must never leave the global header menu open.
   */
  async collapseGlobalNavigation(): Promise<void> {
    await this.page.evaluate(() => {
      const headerRoot = document.querySelector('header, [role="banner"]');
      if (!headerRoot) return;

      const closeButtons = Array.from(
        headerRoot.querySelectorAll('button[aria-expanded="true"], button[aria-label*="Close" i], button')
      ).filter((el) => {
        if (!(el instanceof HTMLElement)) return false;
        const label = [
          el.getAttribute('aria-label'),
          el.getAttribute('title'),
          el.textContent
        ].filter(Boolean).join(' ');
        return /close navigation|open navigation|menu/i.test(label) && el.getAttribute('aria-expanded') === 'true';
      });

      closeButtons.forEach((button) => {
        if (button instanceof HTMLElement) button.click();
      });
    }).catch(() => {});
    await this.page.waitForTimeout(300);
  }

  async waitForImagesToSettle(): Promise<void> {
    await this.page.waitForFunction(() => {
      const images = Array.from(document.images);
      return images.every((img) => img.complete && img.naturalWidth > 0);
    }, { timeout: 15000 }).catch(() => {});
  }

  async waitForStableLayout(): Promise<void> {
    await this.forceScrollToTop();
    await this.page.evaluate(() => document.fonts.ready).catch(() => {});
    await this.waitForImagesToSettle();
    await this.page.waitForFunction(() => {
      const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      const width = Math.max(document.body.scrollWidth, document.documentElement.scrollWidth);
      const previous = (window as unknown as { __visualSnapshotSize?: string }).__visualSnapshotSize;
      const current = `${width}x${height}`;
      (window as unknown as { __visualSnapshotSize?: string }).__visualSnapshotSize = current;
      return previous === current;
    }, { polling: 250, timeout: 5000 }).catch(() => {});
  }

  /**
   * Automatically accepts/dismisses cookie consent banners (`#onetrust-accept-btn-handler`, GDPR banners) if present,
   * and removes any residual OneTrust SDK containers to guarantee zero height discrepancy during full-page screenshots.
   */
  async dismissCookieBanner(): Promise<void> {
    const cookieSelectors = [
      'a:has-text("Accept All Cookies")',
      'a:has-text("Accept Cookies")',
      'a:has-text("Accept All")',
      '[class*="CookieBanner_cookieBanner" i] a:has-text("Accept")',
      '#onetrust-accept-btn-handler',
      '#onetrust-reject-all-handler',
      'button[id*="cookie-accept" i]',
      'button[class*="cookie-accept" i]',
      'button:has-text("Accept Cookies")',
      'button:has-text("Accept All Cookies")',
      'button:has-text("Accept All")',
      'button:has-text("I Accept")',
      'button:has-text("Got it")',
      '.cookie-notice button',
      '#gdpr-banner button',
      '[aria-label*="Cookie" i] button',
    ];

    // 1. Try clicking the accept button with up to 2.5s timeout for script injection
    for (const selector of cookieSelectors) {
      try {
        const btn = this.page.locator(selector).first();
        if (await btn.isVisible({ timeout: 2000 })) {
          await btn.click({ timeout: 1500 });
          await this.page.waitForTimeout(600); // Allow slide-down/fade-out animation to complete
          break;
        }
      } catch {
        // Ignore timeouts if button not found
      }
    }

    // 2. Guarantee zero visual discrepancy: forcibly remove any custom React/CMS or OneTrust banner container from the DOM
    await this.page.evaluate(() => {
      const bannerSelectors = [
        '[class*="CookieBanner_cookieBanner" i]',
        '[class*="cookieBanner" i]',
        '[class*="CookieNotice" i]',
        '#onetrust-banner-sdk',
        '#onetrust-consent-sdk',
        '.onetrust-pc-dark-filter',
        '#gdpr-banner',
        '.cookie-notice',
        '.cookie-banner',
        '#cookie-law-info-bar'
      ];
      bannerSelectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => el.remove());
      });
      // Restore body/html scroll if locked during consent prompt
      document.body.style.overflow = 'auto';
      document.documentElement.style.overflow = 'auto';
    }).catch(() => {});
  }

  /**
   * Visual Testing Hook: Returns locators for dynamic elements (e.g. carousels, timestamps, banners)
   * that must be masked out during visual regression comparisons.
   */
  unstableLocators(): Locator[] {
    return [];
  }
}
