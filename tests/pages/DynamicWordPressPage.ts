// tests/pages/DynamicWordPressPage.ts
import { Page, Locator } from '@playwright/test';
import { BasePage } from './BasePage';
import * as fs from 'fs';
import * as path from 'path';

export interface WordPressPageData {
  id: string;
  name: string;
  path: string;
  liveUrl?: string;
  devUrl?: string;
  maskSelectors?: string[];
}

/**
 * Parses a CSV string (handling quoted fields and both standard/client headers)
 * into an array of WordPressPageData objects.
 */
function parseCsvToDataset(csvContent: string): WordPressPageData[] {
  const lines = csvContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length <= 1) return [];

  // Parse header line
  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const results: WordPressPageData[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // Match fields separated by comma, respecting quotes
    const regex = /(?:^|,)(?:"([^"]*)"|([^",]*))/g;
    const values: string[] = [];
    let match: RegExpExecArray | null;

    while ((match = regex.exec(line)) !== null) {
      if (match.index === regex.lastIndex) {
        regex.lastIndex++;
      }
      const value = match[1] !== undefined ? match[1] : match[2];
      if (value !== undefined) {
        values.push(value.trim());
      }
    }

    if (values.length < 2) continue;

    const rowObj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      rowObj[header] = values[idx] || '';
    });

    const devUrl = rowObj['Dev URL'] || rowObj['devUrl'] || '';
    const liveUrl = rowObj['Live site URL'] || rowObj['liveUrl'] || '';

    let urlPath = rowObj['path'] || '/';
    if (urlPath === '/' && (devUrl || liveUrl)) {
      try {
        const targetUrl = devUrl || liveUrl;
        urlPath = new URL(targetUrl).pathname;
      } catch {
        urlPath = '/';
      }
    }

    const cleanPath = urlPath.replace(/^\/+|\/+$/g, '').replace(/\//g, '-') || 'homepage';
    const id = rowObj['id'] || cleanPath;
    const name = rowObj['name'] || cleanPath.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    const maskRaw = rowObj['maskSelectors'] || '';
    const maskSelectors = maskRaw
      ? maskRaw.split(/[;,]/).map((s) => s.trim()).filter((s) => s.length > 0)
      : [];

    results.push({
      id,
      name,
      path: urlPath,
      liveUrl: liveUrl || undefined,
      devUrl: devUrl || undefined,
      maskSelectors,
    });
  }

  return results;
}

/**
 * Loads the URL dataset dynamically. Checks specifically for the user's root CSV file
 * (product-pages.csv) or test-data CSVs first, then falls back to JSON.
 */
export function loadUrlDataset(): WordPressPageData[] {
  const rootCsv = path.resolve(__dirname, '../../product-pages.csv');
  const csvPath = path.resolve(__dirname, '../../test-data/wp-urls.csv');
  const jsonPath = path.resolve(__dirname, '../../test-data/wp-urls.json');

  if (fs.existsSync(rootCsv)) {
    const csvContent = fs.readFileSync(rootCsv, 'utf-8');
    return parseCsvToDataset(csvContent);
  }

  if (fs.existsSync(csvPath)) {
    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    return parseCsvToDataset(csvContent);
  }

  if (fs.existsSync(jsonPath)) {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  }

  return [];
}

export class DynamicWordPressPage extends BasePage {
  private readonly targetPath: string;
  private readonly customMaskSelectors: string[];

  constructor(page: Page, pageData: WordPressPageData) {
    super(page);
    this.targetPath = pageData.path;
    this.customMaskSelectors = pageData.maskSelectors || [];
  }

  get path(): string {
    return this.targetPath;
  }

  /**
   * Web-first locators for common WordPress structural areas.
   */
  get mainNavigation(): Locator {
    return this.page.getByRole('navigation').first();
  }

  get mainContent(): Locator {
    return this.page.getByRole('main');
  }

  get footerSection(): Locator {
    return this.page.getByRole('contentinfo');
  }

  /**
   * Visual Testing Hook Override:
   * Combines standard unstable WordPress locators (#wpadminbar, cookie consent, timestamps)
   * with any page-specific mask selectors defined in the dataset.
   */
  /**
   * Extracts computed font families, table cell spacing (`padding-left/right`),
   * and border/divider lines to check for DOM/CSS discrepancies across Dev vs. Live.
   */
  async extractDomAndStyleMetrics() {
    return await this.page.evaluate(() => {
      const metrics = {
        fonts: [] as { selector: string; text: string; fontFamily: string; fontSize: string }[],
        tableCells: [] as { index: number; text: string; paddingLeft: string; paddingRight: string; width: string }[],
        borderLines: [] as { selector: string; borderTop: string; borderBottom: string }[],
      };

      // 1. Check Typography & Font Families
      const typoSelectors = ['h1', 'h2', 'h3', '.entry-content p', 'table td', '.menu-item a'];
      typoSelectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el, idx) => {
          if (idx > 5) return; // Limit check to top 5 of each type
          const style = window.getComputedStyle(el);
          metrics.fonts.push({
            selector: `${sel}[${idx}]`,
            text: (el.textContent || '').trim().slice(0, 30),
            fontFamily: style.fontFamily,
            fontSize: style.fontSize,
          });
        });
      });

      // 2. Check Table Column & Cell Spacing
      document.querySelectorAll('table td, table th').forEach((el, idx) => {
        if (idx > 15) return;
        const style = window.getComputedStyle(el);
        metrics.tableCells.push({
          index: idx,
          text: (el.textContent || '').trim().slice(0, 30),
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          width: style.width,
        });
      });

      // 3. Check Divider/Border Lines (Headers, Footers, Menu items, Search containers)
      const borderSelectors = ['header', 'footer', '.menu', '.search-form', 'input[type="search"]', 'button', 'hr', '[class*="divider"]'];
      borderSelectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el, idx) => {
          if (idx > 5) return;
          const style = window.getComputedStyle(el);
          metrics.borderLines.push({
            selector: `${sel}[${idx}]`,
            borderTop: style.borderTop,
            borderBottom: style.borderBottom,
          });
        });
      });

      return metrics;
    });
  }

  /**
   * Compares DOM metrics between this page (Dev) and livePage (Live).
   * Returns specific arrays of font, spacing, and border line discrepancies.
   */
  async verifyDomAndStyleConsistency(livePage: Page, outputDir?: string) {
    const [devMetrics, liveMetrics] = await Promise.all([
      this.extractDomAndStyleMetrics(),
      new DynamicWordPressPage(livePage, { id: '', name: '', path: '' }).extractDomAndStyleMetrics(),
    ]);

    const fontMismatches: string[] = [];
    const spacingMismatches: string[] = [];
    const missingLines: string[] = [];

    // Compare Fonts
    liveMetrics.fonts.forEach((liveFont, idx) => {
      const devFont = devMetrics.fonts[idx];
      if (devFont && liveFont.fontFamily !== devFont.fontFamily) {
        fontMismatches.push(`Font mismatch on ${liveFont.selector} ("${liveFont.text}"): Live=${liveFont.fontFamily} vs Dev=${devFont.fontFamily}`);
      }
    });

    // Compare Table Cell Spacing
    liveMetrics.tableCells.forEach((liveCell, idx) => {
      const devCell = devMetrics.tableCells[idx];
      if (devCell && (liveCell.paddingLeft !== devCell.paddingLeft || liveCell.paddingRight !== devCell.paddingRight)) {
        spacingMismatches.push(`Table cell spacing mismatch on cell #${idx} ("${liveCell.text}"): Live padding=(${liveCell.paddingLeft}, ${liveCell.paddingRight}) vs Dev padding=(${devCell.paddingLeft}, ${devCell.paddingRight})`);
      }
    });

    // Compare Border Lines
    liveMetrics.borderLines.forEach((liveBorder, idx) => {
      const devBorder = devMetrics.borderLines[idx];
      if (devBorder && (liveBorder.borderBottom !== devBorder.borderBottom || liveBorder.borderTop !== devBorder.borderTop)) {
        if (liveBorder.borderBottom !== 'none' && devBorder.borderBottom === 'none') {
          missingLines.push(`Missing bottom divider line on ${liveBorder.selector}: Live has borderBottom="${liveBorder.borderBottom}", Dev has "none"`);
        } else if (liveBorder.borderTop !== 'none' && devBorder.borderTop === 'none') {
          missingLines.push(`Missing top divider line on ${liveBorder.selector}: Live has borderTop="${liveBorder.borderTop}", Dev has "none"`);
        }
      }
    });

    if (outputDir) {
      try {
        if (!fs.existsSync(outputDir)) {
          fs.mkdirSync(outputDir, { recursive: true });
        }
        fs.writeFileSync(
          path.join(outputDir, 'dom-discrepancies.json'),
          JSON.stringify({ fontMismatches, spacingMismatches, missingLines }, null, 2),
          'utf-8'
        );
      } catch (e) {
        console.warn('Could not save dom-discrepancies.json:', e);
      }
    }

    return { fontMismatches, spacingMismatches, missingLines };
  }

  override unstableLocators(): Locator[] {
    // Per user instruction: No masking applied across Desktop or Mobile comparisons
    return [];
  }
}
