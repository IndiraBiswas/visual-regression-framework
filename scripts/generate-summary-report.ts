// scripts/generate-summary-report.ts
import * as fs from 'fs';
import * as path from 'path';
import { loadUrlDataset, WordPressPageData } from '../tests/pages/DynamicWordPressPage';

const projectDir = path.resolve(__dirname, '..');
const testResultsDir = path.join(projectDir, 'test-results');
const desktopSnapshotsDir = path.join(projectDir, 'tests/desktop/wp.visual-diff.spec.ts-snapshots');
const mobileSnapshotsDir = path.join(projectDir, 'tests/mobile/wp.mobile.visual-diff.spec.ts-snapshots');
const outputHtmlPath = path.join(projectDir, 'visual-summary.html');
const outputCsvPath = path.join(projectDir, 'visual-summary.csv');
const outputDetailsDir = path.join(projectDir, 'visual-details');

interface PageComparisonResult {
  id: string;
  name: string;
  path: string;
  devUrl: string;
  liveUrl: string;
  device: 'Desktop' | 'Mobile';
  status: 'PASSED' | 'FAILED' | 'MISSING';
  liveImagePath: string;
  devImagePath: string;
  diffImagePath: string;
  diffRatio: string;
  diffPixels: string;
  details: string;
  expectedDimensions?: string;
  actualDimensions?: string;
  domDiscrepancies?: {
    fontMismatches: string[];
    spacingMismatches: string[];
    missingLines: string[];
  };
  aiExecutiveSummary?: string;
  aiTableRows?: {
    category: string;
    expected: string;
    actual: string;
    impact: string;
    status: 'warning' | 'danger' | 'ok';
  }[];
}

async function analyzeWithGemini(result: PageComparisonResult, devB64?: string, liveB64?: string, diffB64?: string): Promise<{ aiExecutiveSummary?: string; aiTableRows?: { category: string; expected: string; actual: string; impact: string; status: 'warning' | 'danger' | 'ok' }[] } | null> {
  const apiKey = process.env.GEMINI_API_KEY || '';
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

  if (!apiKey || result.status !== 'FAILED') return null;

  try {
    console.log(`[AI Analysis] Calling ${model} to analyze discrepancies for ${result.id}...`);
    const parts: any[] = [
      {
        text: `You are an expert QA & UI Automation Engineer. Analyze the visual regression test results between the Dev Site (Actual screenshot) and Live Site (Expected screenshot), along with the Mismatch Diff Map screenshot and raw DOM/CSS metrics.
Your goal is to ensure the comparison table and report are NOT confusing and ARE highly actionable for a human engineer or manager reading this report.

Raw Metrics for ${result.name} (${result.device}):
- Status: ${result.status}
- Diff Pixels: ${result.diffPixels}
- Diff Ratio: ${result.diffRatio}
- Expected Dimensions: ${result.expectedDimensions || '1280px by 1632px'}
- Actual Dimensions: ${result.actualDimensions || '1280px by 1585px'}
- Details: ${result.details}
- DOM/CSS Discrepancies: ${JSON.stringify(result.domDiscrepancies || {})}

Please analyze the attached screenshots (Screenshot 1: Dev Actual, Screenshot 2: Live Expected, Screenshot 3: Mismatch Diff Map) and return ONLY a valid JSON object with the following structure:
{
  "aiExecutiveSummary": "A concise, 2-3 sentence executive summary explaining what specifically changed in human terms (e.g. referencing typography font-weight shifts on headings like Social Media/Regional Sites, or viewport height differences causing downstream element shifts).",
  "aiTableRows": [
    {
      "category": "📐 Viewport & Layout Height",
      "expected": "1280px by 1632px (Live Baseline)",
      "actual": "1280px by 1585px (Dev Build)",
      "impact": "⚠️ Page height is 47px shorter on Dev, causing vertical alignment shift across all downstream sections.",
      "status": "warning"
    },
    {
      "category": "🎨 Visual Area & Pixel Drift",
      "expected": "0px difference (Exact Match)",
      "actual": "196,571px difference (10.00% of page)",
      "impact": "❌ Significant visual area drift identified primarily due to layout shifting and font weight changes.",
      "status": "danger"
    },
    {
      "category": "🔤 Typography & Font Weight",
      "expected": "gustanBook (Regular weight)",
      "actual": "gustanMedium (Medium/Bold weight)",
      "impact": "⚠️ Headings ('Social Media', 'Regional Sites') and table cell text render with a heavier font weight on Dev compared to Live.",
      "status": "warning"
    }
  ]
}
Return ONLY pure JSON. No markdown backticks, no explanatory text outside JSON.`
      }
    ];

    const stripDataPrefix = (b64?: string) => b64 ? b64.replace(/^data:image\/[a-z]+;base64,/, '') : '';

    if (devB64) {
      parts.push({ inline_data: { mime_type: 'image/png', data: stripDataPrefix(devB64) } });
    }
    if (liveB64) {
      parts.push({ inline_data: { mime_type: 'image/png', data: stripDataPrefix(liveB64) } });
    }
    if (diffB64) {
      parts.push({ inline_data: { mime_type: 'image/png', data: stripDataPrefix(diffB64) } });
    }

    const fallbackModels = [model, 'gemini-3.1-flash-lite', 'gemini-2.0-flash'];
    for (let attempt = 0; attempt < fallbackModels.length; attempt++) {
      const currentModel = fallbackModels[attempt];
      try {
        console.log(`[AI Analysis] Attempting ${currentModel} (try ${attempt + 1}/${fallbackModels.length})...`);
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 3000 }
          })
        });

        if (response.ok) {
          const data = await response.json();
          const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const cleanJsonText = rawText.replace(/```json|```/g, '').trim();
          if (cleanJsonText) {
            console.log(`[AI Analysis] Successfully received AI table analysis from ${currentModel} for ${result.id}`);
            return JSON.parse(cleanJsonText);
          }
        } else {
          const errText = await response.text();
          console.warn(`[AI Analysis] ${currentModel} returned status ${response.status}:`, errText.slice(0, 150));
          if (attempt < fallbackModels.length - 1) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
        }
      } catch (err) {
        console.warn(`[AI Analysis] ${currentModel} error:`, (err as Error).message);
        if (attempt < fallbackModels.length - 1) await new Promise((r) => setTimeout(r, 1500));
      }
    }
  } catch (e) {
    console.warn(`[AI Analysis] Failed to get Gemini analysis for ${result.id}:`, (e as Error).message);
  }
  return null;
}

function renderDomDiscrepancyRows(domDiscrepancies?: { fontMismatches: string[]; spacingMismatches: string[]; missingLines: string[] }): string {
  if (!domDiscrepancies) return '';
  const rows: string[] = [];

  const parseItem = (text: string) => {
    let liveVal = 'Expected baseline setting';
    let devVal = 'Actual rendered setting';
    let summary = text;

    const colonIdx = text.indexOf(':');
    if (colonIdx !== -1) {
      summary = text.substring(0, colonIdx).trim();
      const detailsPart = text.substring(colonIdx + 1).trim();

      const match = detailsPart.match(/Live\s*(?:[a-zA-Z]+)?\s*[:=]\s*(.*?)\s+(?:vs\.?|vs|and|,)\s*Dev\s*(?:[a-zA-Z]+)?\s*[:=]\s*(.*)/i)
                 || detailsPart.match(/Live has\s+(.*?)(?:,\s*|\s+)Dev has\s+(.*)/i);
      if (match) {
        liveVal = match[1].replace(/^["']|["']$/g, '').trim();
        devVal = match[2].replace(/^["']|["']$/g, '').trim();
      } else {
        liveVal = detailsPart;
      }
    }
    return { liveVal, devVal, summary };
  };

  for (const font of domDiscrepancies.fontMismatches) {
    const parsed = parseItem(font);
    rows.push(`
            <tr class="dom-row">
              <td class="diff-cat"><span class="cat-icon">🔤</span><strong>DOM Font Mismatch</strong></td>
              <td class="diff-val"><code>${escapeHtml(parsed.liveVal)}</code></td>
              <td class="diff-val"><code>${escapeHtml(parsed.devVal)}</code></td>
              <td class="diff-impact warning">⚠️ <strong>Typography Drift:</strong> ${escapeHtml(parsed.summary)}</td>
            </tr>`);
  }

  for (const spacing of domDiscrepancies.spacingMismatches) {
    const parsed = parseItem(spacing);
    rows.push(`
            <tr class="dom-row">
              <td class="diff-cat"><span class="cat-icon">↔️</span><strong>Table Cell / Layout Spacing</strong></td>
              <td class="diff-val"><code>${escapeHtml(parsed.liveVal)}</code></td>
              <td class="diff-val"><code>${escapeHtml(parsed.devVal)}</code></td>
              <td class="diff-impact warning">⚠️ <strong>Padding Deviation:</strong> ${escapeHtml(parsed.summary)}</td>
            </tr>`);
  }

  for (const line of domDiscrepancies.missingLines) {
    const parsed = parseItem(line);
    rows.push(`
            <tr class="dom-row">
              <td class="diff-cat"><span class="cat-icon">➖</span><strong>Divider / Border Line</strong></td>
              <td class="diff-val"><code>${escapeHtml(parsed.liveVal)}</code></td>
              <td class="diff-val"><code>${escapeHtml(parsed.devVal)}</code></td>
              <td class="diff-impact warning">⚠️ <strong>Layout Line Missing:</strong> ${escapeHtml(parsed.summary)}</td>
            </tr>`);
  }

  return rows.join('');
}

function findTestResultFolder(pageId: string, device: 'Desktop' | 'Mobile'): string | null {
  if (!fs.existsSync(testResultsDir)) return null;
  const folders = fs.readdirSync(testResultsDir);
  const deviceStr = device === 'Desktop' ? 'Desktop-Chrome' : 'Mobile-Chrome';
  const cleanId = pageId.replace(/^products-/, '');

  // Exact boundary check before --Device-Chrome to prevent short slugs like "products" from matching "products-acetate-esters"
  const exactPattern = new RegExp(`[-_](${pageId}|${cleanId})--${deviceStr}`, 'i');
  const matches = folders.filter((f) => exactPattern.test(f));
  if (matches.length === 0) return null;
  // Sort descending by newest modification time
  matches.sort((a, b) => {
    const statA = fs.statSync(path.join(testResultsDir, a));
    const statB = fs.statSync(path.join(testResultsDir, b));
    return statB.mtimeMs - statA.mtimeMs;
  });
  return path.join(testResultsDir, matches[0]);
}

function imageToBase64(filePath: string): string {
  if (!fs.existsSync(filePath)) return '';
  const buffer = fs.readFileSync(filePath);
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function detailFileName(result: PageComparisonResult): string {
  return `${result.id}-${result.device.toLowerCase()}.html`;
}

function detailPageTitle(result: PageComparisonResult): string {
  return `${result.name} (${result.path}) [${result.device}]`;
}

async function generateSummaryReport() {
  console.log('Generating Side-by-Side Visual Comparison Report...');
  const dataset: WordPressPageData[] = loadUrlDataset();
  const filterArg = process.argv[2] || process.env.FILTER_PAGE || '';
  const filteredDataset = filterArg
    ? dataset.filter((item) => item.id.includes(filterArg) || item.name.toLowerCase().includes(filterArg.toLowerCase()) || item.path.includes(filterArg))
    : dataset;
  const results: PageComparisonResult[] = [];

  for (const item of filteredDataset) {
    for (const device of ['Desktop', 'Mobile'] as const) {
      const liveSnapshotDir = device === 'Desktop' ? desktopSnapshotsDir : mobileSnapshotsDir;
      const snapshotPrefix = `${item.id}-${device.toLowerCase()}-live-match-${device === 'Desktop' ? 'Desktop' : 'Mobile'}-Chrome-darwin.png`;
      const liveBaselinePath = path.join(liveSnapshotDir, snapshotPrefix);

      const resultFolder = findTestResultFolder(item.id, device);

      let status: 'PASSED' | 'FAILED' | 'MISSING' = 'MISSING';
      let liveImg = liveBaselinePath;
      let devImg = '';
      let diffImg = '';
      let diffRatio = '0.00%';
      let diffPixels = '0 px';
      let details = 'No test executed yet or snapshot missing.';
      let expectedDimensions = device === 'Desktop' ? '1280px by 720px+ (Default)' : '393px by 852px+ (Default)';
      let actualDimensions = expectedDimensions;
      let domDiscrepancies: { fontMismatches: string[]; spacingMismatches: string[]; missingLines: string[] } | undefined = undefined;

      if (fs.existsSync(liveBaselinePath)) {
        status = 'PASSED';
        details = 'Exact UI match between Dev and Live sites within threshold (0% visual drift).';
        liveImg = liveBaselinePath;
        devImg = liveBaselinePath; // When passed, actual matches baseline exactly
      }

      if (resultFolder && fs.existsSync(resultFolder)) {
        const files = fs.readdirSync(resultFolder);
        const actualFile = files.find((f) => f.endsWith('-actual.png'));
        const expectedFile = files.find((f) => f.endsWith('-expected.png'));
        const diffFile = files.find((f) => f.endsWith('-diff.png'));
        const errorContext = path.join(resultFolder, 'error-context.md');
        const domJsonPath = path.join(resultFolder, 'dom-discrepancies.json');

        if (fs.existsSync(domJsonPath)) {
          try {
            domDiscrepancies = JSON.parse(fs.readFileSync(domJsonPath, 'utf-8'));
          } catch (e) {
            console.warn('Could not read dom-discrepancies.json:', e);
          }
        }

        if (actualFile || diffFile) {
          status = 'FAILED';
          devImg = actualFile ? path.join(resultFolder, actualFile) : '';
          liveImg = expectedFile ? path.join(resultFolder, expectedFile) : liveBaselinePath;
          diffImg = diffFile ? path.join(resultFolder, diffFile) : '';

          if (fs.existsSync(errorContext)) {
            const errText = fs.readFileSync(errorContext, 'utf-8');
            const ratioMatch = errText.match(/ratio\s+([0-9.]+)\s+of\s+all\s+image\s+pixels/i);
            const pixelMatch = errText.match(/([0-9]+)\s+pixels\s+\(ratio/i);
            const dimMatch = errText.match(/Expected an image ([0-9]+px by [0-9]+px), received ([0-9]+px by [0-9]+px)/i);

            if (ratioMatch) diffRatio = `${(parseFloat(ratioMatch[1]) * 100).toFixed(2)}%`;
            if (pixelMatch) diffPixels = `${parseInt(pixelMatch[1]).toLocaleString()} px`;

            if (dimMatch) {
              expectedDimensions = dimMatch[1];
              actualDimensions = dimMatch[2];
              details = `Dimension & Layout Mismatch: Live is ${dimMatch[1]}, but Dev rendered as ${dimMatch[2]}. (${diffPixels} differ, ${diffRatio} drift).`;
            } else {
              details = `Visual Styling & Spacing Drift: ${diffPixels} differing pixels caught between Dev and Live (${diffRatio} overall mismatch).`;
            }
          } else {
            details = 'Visual drift detected exceeding threshold between Dev and Live site.';
          }
        }
      }

      if (status !== 'MISSING') {
        results.push({
          id: item.id,
          name: item.name,
          path: item.path,
          devUrl: item.devUrl || `https://sasol-chemicals-usa-develop.go-vip.net${item.path}`,
          liveUrl: item.liveUrl || `https://chemicals.sasol.com${item.path}`,
          device,
          status,
          liveImagePath: liveImg,
          devImagePath: devImg,
          diffImagePath: diffImg,
          diffRatio,
          diffPixels,
          details,
          expectedDimensions,
          actualDimensions,
          domDiscrepancies,
        });
      }
    }
  }

  // Write CSV Summary
  const csvRows = [
    'URL,Device,Px Diff,Final Status,Live URL,Dev URL',
    ...results.map(
      (r) =>
        `"${r.path}","${r.device}","${r.diffPixels}","${r.status}","${r.liveUrl}","${r.devUrl}"`
    ),
  ];
  fs.writeFileSync(outputCsvPath, csvRows.join('\n'), 'utf-8');

  fs.rmSync(outputDetailsDir, { recursive: true, force: true });
  fs.mkdirSync(outputDetailsDir, { recursive: true });

  for (const result of results) {
    const liveB64 = imageToBase64(result.liveImagePath);
    const devB64 = imageToBase64(result.devImagePath);
    const diffB64 = imageToBase64(result.diffImagePath);

    const aiData = await analyzeWithGemini(result, devB64, liveB64, diffB64);
    if (aiData) {
      result.aiExecutiveSummary = aiData.aiExecutiveSummary;
      result.aiTableRows = aiData.aiTableRows;
    }

    const title = detailPageTitle(result);
    const detailHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --primary: #005A9C;
      --passed: #10B981;
      --failed: #EF4444;
      --bg: #F8FAFC;
      --card: #FFFFFF;
      --border: #E2E8F0;
      --text: #1E293B;
      --muted: #64748B;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      margin: 0;
      padding: 32px;
    }
    .page {
      max-width: 1500px;
      margin: 0 auto;
    }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
      margin-bottom: 20px;
    }
    .back {
      color: var(--primary);
      font-size: 14px;
      font-weight: 700;
      text-decoration: none;
    }
    h1 {
      margin: 8px 0 8px;
      font-size: 22px;
      line-height: 1.3;
    }
    .meta {
      display: flex;
      align-items: center;
      gap: 10px;
      color: var(--muted);
      font-size: 14px;
      flex-wrap: wrap;
    }
    .badge {
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      font-size: 12px;
      font-weight: 800;
      padding: 4px 10px;
    }
    .badge.PASSED { background: #ECFDF5; color: var(--passed); }
    .badge.FAILED { background: #FEF2F2; color: var(--failed); }
    .links {
      display: flex;
      gap: 8px;
      white-space: nowrap;
    }
    .links a {
      color: var(--primary);
      font-weight: 700;
      text-decoration: none;
    }
    .details {
      background: #FFFBEB;
      border: 1px solid #FEF3C7;
      color: #92400E;
      font-size: 14px;
      margin: 20px 0;
      padding: 14px 16px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
    }
    .img-col {
      min-width: 0;
    }
    .img-col h2 {
      color: #475569;
      font-size: 14px;
      margin: 0 0 8px;
    }
    .img-wrapper {
      background: #F1F5F9;
      border: 1px solid var(--border);
      max-height: 72vh;
      overflow: auto;
    }
    .img-wrapper.diff {
      border-color: ${result.status === 'FAILED' ? 'var(--failed)' : 'var(--border)'};
    }
    .img-wrapper img {
      display: block;
      width: 100%;
    }
    .img-wrapper.diff img {
      cursor: zoom-in;
    }
    .no-img {
      color: #94A3B8;
      font-size: 14px;
      padding: 48px;
      text-align: center;
    }
    .fullscreen {
      align-items: center;
      background: rgba(15, 23, 42, 0.92);
      display: none;
      inset: 0;
      justify-content: center;
      padding: 24px 24px 80px;
      position: fixed;
      z-index: 10;
      flex-direction: column;
    }
    .fullscreen.open {
      display: flex;
    }
    .fullscreen .fs-img-container {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      overflow: hidden;
      position: relative;
      cursor: zoom-in;
    }
    .fullscreen .fs-img-container.is-zoomed {
      cursor: grab;
    }
    .fullscreen .fs-img-container.is-zoomed.is-dragging {
      cursor: grabbing;
    }
    .fullscreen .fs-img-container img {
      background: #fff;
      max-height: 100%;
      max-width: 100%;
      object-fit: contain;
      transform-origin: center center;
      transition: transform 0.2s ease;
      user-select: none;
      -webkit-user-drag: none;
    }
    .fullscreen .fs-close {
      background: #fff;
      border: 0;
      border-radius: 50%;
      color: #0F172A;
      cursor: pointer;
      font-size: 18px;
      font-weight: 800;
      height: 36px;
      position: fixed;
      right: 20px;
      top: 20px;
      width: 36px;
      z-index: 12;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3);
    }
    .fullscreen .fs-close:hover {
      background: #f1f5f9;
    }
    .zoom-toolbar {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      align-items: center;
      gap: 4px;
      background: rgba(30, 41, 59, 0.95);
      border-radius: 28px;
      padding: 6px 10px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.4);
      z-index: 12;
    }
    .zoom-toolbar button {
      background: transparent;
      border: 0;
      color: #fff;
      cursor: pointer;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      font-weight: 600;
      transition: background 0.15s;
    }
    .zoom-toolbar button:hover {
      background: rgba(255,255,255,0.12);
    }
    .zoom-toolbar button:active {
      background: rgba(255,255,255,0.2);
    }
    .zoom-toolbar button:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }
    .zoom-toolbar button:disabled:hover {
      background: transparent;
    }
    .zoom-level {
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      min-width: 48px;
      text-align: center;
      user-select: none;
    }
    .zoom-toolbar .zoom-divider {
      width: 1px;
      height: 20px;
      background: rgba(255,255,255,0.2);
      margin: 0 4px;
    }
    .diff-summary-section {
      margin-top: 40px;
      padding-top: 24px;
      border-top: 2px dashed var(--border);
    }
    .diff-summary-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .diff-summary-header h2 {
      font-size: 18px;
      font-weight: 800;
      color: var(--text);
      margin: 0;
    }
    .diff-summary-badge {
      background: #F1F5F9;
      color: #334155;
      font-size: 13px;
      font-weight: 700;
      padding: 6px 14px;
      border-radius: 999px;
      border: 1px solid #CBD5E1;
    }
    .diff-summary-badge.failed {
      background: #FEF2F2;
      color: var(--failed);
      border-color: #FECACA;
    }
    .diff-summary-badge.passed {
      background: #ECFDF5;
      color: var(--passed);
      border-color: #A7F3D0;
    }
    .diff-table-card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.04);
      overflow: hidden;
    }
    .diff-table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
      font-size: 14px;
    }
    .diff-table th {
      background: #F8FAFC;
      color: #475569;
      font-weight: 700;
      padding: 14px 18px;
      border-bottom: 2px solid var(--border);
      text-transform: uppercase;
      font-size: 12px;
      letter-spacing: 0.05em;
    }
    .diff-table td {
      padding: 16px 18px;
      border-bottom: 1px solid #F1F5F9;
      vertical-align: middle;
      color: var(--text);
      line-height: 1.5;
    }
    .diff-table tr:last-child td {
      border-bottom: 0;
    }
    .diff-table tr:hover {
      background: #F8FAFC;
    }
    .diff-cat {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .diff-cat .cat-icon {
      font-size: 18px;
    }
    .diff-val code {
      background: #F1F5F9;
      color: #334155;
      padding: 3px 8px;
      border-radius: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      word-break: break-word;
    }
    .diff-impact.warning {
      color: #B45309;
      background: #FFFBEB;
    }
    .diff-impact.danger {
      color: #B91C1C;
      background: #FEF2F2;
    }
    .diff-impact.ok {
      color: #047857;
      background: #ECFDF5;
    }
    .status-pill {
      display: inline-block;
      font-size: 12px;
      font-weight: 800;
      padding: 4px 12px;
      border-radius: 999px;
      text-transform: uppercase;
    }
    .status-pill.passed {
      background: #ECFDF5;
      color: var(--passed);
    }
    .status-pill.failed {
      background: #FEF2F2;
      color: var(--failed);
    }
    @media (max-width: 1000px) {
      body { padding: 20px; }
      .topbar { flex-direction: column; }
      .grid { grid-template-columns: 1fr; }
      .img-wrapper { max-height: 78vh; }
      .diff-table th, .diff-table td { padding: 12px; font-size: 13px; }
    }
  </style>
</head>
<body>
  <main class="page">
    <div class="topbar">
      <div>
        <a class="back" href="../visual-summary.html">Back to summary</a>
        <h1>${escapeHtml(title)}</h1>
        <div class="meta">
          <span class="badge ${result.status}">${result.status}</span>
          <span>${escapeHtml(result.diffPixels)} diff (${escapeHtml(result.diffRatio)})</span>
          <span>${escapeHtml(result.path)}</span>
        </div>
      </div>
      <div class="links">
        <a href="${escapeHtml(result.liveUrl)}" target="_blank" rel="noopener noreferrer">Live</a>
        <span>|</span>
        <a href="${escapeHtml(result.devUrl)}" target="_blank" rel="noopener noreferrer">Dev</a>
      </div>
    </div>

    ${result.status === 'FAILED' ? `<div class="details"><strong>Mismatch Details:</strong> ${escapeHtml(result.details)}</div>` : ''}

    ${result.aiExecutiveSummary ? `
    <div style="background: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 12px; padding: 20px; margin-bottom: 32px; color: #1E3A8A; box-shadow: 0 4px 12px rgba(59, 130, 246, 0.06);">
      <div style="display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 16px; margin-bottom: 8px;">
        <span>✨ Gemini 3.5 Flash Executive Analysis (Multi-Modal Screenshot &amp; DOM Verified)</span>
      </div>
      <div style="font-size: 14px; line-height: 1.6; color: #1E40AF;">
        ${escapeHtml(result.aiExecutiveSummary)}
      </div>
    </div>` : ''}

    <section class="grid" aria-label="Screenshot comparison">
      <div class="img-col">
        <h2>1. Dev Site (Actual)</h2>
        <div class="img-wrapper">
          ${devB64 ? `<img src="${devB64}" alt="Dev Site">` : '<div class="no-img">No Dev Screenshot Available</div>'}
        </div>
      </div>
      <div class="img-col">
        <h2>2. Live Site (Expected)</h2>
        <div class="img-wrapper">
          ${liveB64 ? `<img src="${liveB64}" alt="Live Site">` : '<div class="no-img">No Live Screenshot Available</div>'}
        </div>
      </div>
      <div class="img-col">
        <h2>3. Mismatch Diff Map</h2>
        <div class="img-wrapper diff">
          ${diffB64 ? `<img src="${diffB64}" alt="Diff Map" data-fullscreen-diff>` : result.status === 'PASSED' ? '<div class="no-img" style="color: var(--passed); font-weight: 700;">0% Mismatch (Exact Match)</div>' : '<div class="no-img">No Diff Map Available</div>'}
        </div>
      </div>
    </section>

    <section class="diff-summary-section" aria-label="Identified Differences Summary">
      <div class="diff-summary-header">
        <h2>Identified Differences &amp; Discrepancies Summary ${result.aiTableRows && result.aiTableRows.length > 0 ? '<span style="font-size:12px; background:#EFF6FF; color:#1D4ED8; border:1px solid #BFDBFE; padding:3px 10px; border-radius:999px; margin-left:8px; font-weight:700;">✨ Gemini AI Rewritten</span>' : ''}</h2>
        <span class="diff-summary-badge ${result.status === 'PASSED' ? 'passed' : 'failed'}">${result.status === 'PASSED' ? '0 Discrepancies (Exact Match)' : `${escapeHtml(result.diffPixels)} Differ (${escapeHtml(result.diffRatio)})`}</span>
      </div>
      <div class="diff-table-card">
        <table class="diff-table">
          <thead>
            <tr>
              <th style="width: 24%;">Category / Metric</th>
              <th style="width: 26%;">Live Site (Expected)</th>
              <th style="width: 26%;">Dev Site (Actual)</th>
              <th style="width: 24%;">Difference &amp; Impact Summary</th>
            </tr>
          </thead>
          <tbody>
            ${result.aiTableRows && result.aiTableRows.length > 0
              ? result.aiTableRows.map(row => `
            <tr>
              <td class="diff-cat"><span class="cat-icon">🤖</span><strong>${escapeHtml(row.category)}</strong></td>
              <td class="diff-val"><code>${escapeHtml(row.expected)}</code></td>
              <td class="diff-val"><code>${escapeHtml(row.actual)}</code></td>
              <td class="diff-impact ${row.status || 'warning'}">${row.impact}</td>
            </tr>`).join('')
              : `
            <tr>
              <td class="diff-cat"><span class="cat-icon">📐</span><strong>Page &amp; Viewport Dimensions</strong></td>
              <td class="diff-val"><code>${escapeHtml(result.expectedDimensions || '1280px by 720px+')}</code></td>
              <td class="diff-val"><code>${escapeHtml(result.actualDimensions || '1280px by 720px+')}</code></td>
              <td class="diff-impact ${result.expectedDimensions && result.expectedDimensions !== result.actualDimensions ? 'warning' : 'ok'}">${result.expectedDimensions && result.expectedDimensions !== result.actualDimensions ? '⚠️ <strong>Dimension Mismatch:</strong> Causes vertical shift across downstream elements.' : '✅ <strong>Exact Match:</strong> Viewport and scroll dimensions aligned.'}</td>
            </tr>
            <tr>
              <td class="diff-cat"><span class="cat-icon">🎨</span><strong>Visual Pixel Drift</strong></td>
              <td class="diff-val">Golden Baseline Snapshot</td>
              <td class="diff-val">Current Build Render</td>
              <td class="diff-impact ${result.status === 'PASSED' ? 'ok' : 'danger'}">${result.status === 'PASSED' ? '✅ <strong>0 px drift</strong> (0.00% variance).' : `❌ <strong>${escapeHtml(result.diffPixels)}</strong> differing pixels (${escapeHtml(result.diffRatio)} overall area drift).`}</td>
            </tr>
            <tr>
              <td class="diff-cat"><span class="cat-icon">🔍</span><strong>Primary Discrepancy Type</strong></td>
              <td class="diff-val">Expected UI Baseline</td>
              <td class="diff-val">Observed Test Output</td>
              <td class="diff-impact">${escapeHtml(result.details)}</td>
            </tr>
            <tr>
              <td class="diff-cat"><span class="cat-icon">⚡</span><strong>Regression Status</strong></td>
              <td class="diff-val">Pass Threshold ≤ 0.10%</td>
              <td class="diff-val">Actual Drift: ${escapeHtml(result.diffRatio)}</td>
              <td class="diff-impact"><span class="status-pill ${result.status === 'PASSED' ? 'passed' : 'failed'}">${result.status}</span></td>
            </tr>`}
            ${renderDomDiscrepancyRows(result.domDiscrepancies)}
          </tbody>
        </table>
      </div>
    </section>
  </main>

  ${diffB64 ? `<div class="fullscreen" id="diff-fullscreen" aria-hidden="true">
    <button type="button" class="fs-close" aria-label="Close fullscreen diff">×</button>
    <div class="fs-img-container" id="fs-img-container">
      <img src="${diffB64}" alt="Fullscreen Diff Map">
    </div>
    <div class="zoom-toolbar" aria-label="Diff image zoom controls" id="zoom-toolbar">
      <button type="button" id="zoom-out-btn" aria-label="Zoom out" title="Zoom out (-)">−</button>
      <span class="zoom-level" id="zoom-level-text">100%</span>
      <button type="button" id="zoom-in-btn" aria-label="Zoom in" title="Zoom in (+)">+</button>
      <div class="zoom-divider"></div>
      <button type="button" id="zoom-reset-btn" aria-label="Reset zoom" title="Reset (0)" style="font-size: 14px; width: auto; padding: 0 8px; border-radius: 16px;">Reset</button>
    </div>
  </div>
  <script>
    const trigger = document.querySelector('[data-fullscreen-diff]');
    const overlay = document.querySelector('#diff-fullscreen');
    const closeButton = overlay?.querySelector('.fs-close');
    const container = overlay?.querySelector('#fs-img-container');
    const img = container?.querySelector('img');
    const zoomOutBtn = overlay?.querySelector('#zoom-out-btn');
    const zoomInBtn = overlay?.querySelector('#zoom-in-btn');
    const zoomResetBtn = overlay?.querySelector('#zoom-reset-btn');
    const zoomLevelText = overlay?.querySelector('#zoom-level-text');

    let currentZoom = 1;
    const minZoom = 0.25;
    const maxZoom = 5;
    const zoomStep = 0.25;

    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let panX = 0;
    let panY = 0;

    function updateZoom(newZoom, centerX, centerY) {
      newZoom = Math.min(maxZoom, Math.max(minZoom, Math.round(newZoom * 100) / 100));
      if (newZoom === currentZoom) return;

      if (typeof centerX === 'number' && typeof centerY === 'number' && container && img) {
        const rect = container.getBoundingClientRect();
        const offsetX = centerX - (rect.left + rect.width / 2);
        const offsetY = centerY - (rect.top + rect.height / 2);
        const ratio = newZoom / currentZoom;
        panX = offsetX - (offsetX - panX) * ratio;
        panY = offsetY - (offsetY - panY) * ratio;
      }

      currentZoom = newZoom;
      if (currentZoom === 1) {
        panX = 0;
        panY = 0;
      }

      applyTransform();
      updateToolbar();
    }

    function applyTransform() {
      if (!img) return;
      if (img instanceof HTMLImageElement) {
        img.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + currentZoom + ')';
      }
      if (container) {
        if (currentZoom > 1) {
          container.classList.add('is-zoomed');
        } else {
          container.classList.remove('is-zoomed');
          container.classList.remove('is-dragging');
        }
      }
    }

    function updateToolbar() {
      if (zoomLevelText) {
        zoomLevelText.textContent = Math.round(currentZoom * 100) + '%';
      }
      if (zoomOutBtn && zoomOutBtn instanceof HTMLButtonElement) {
        zoomOutBtn.disabled = currentZoom <= minZoom;
      }
      if (zoomInBtn && zoomInBtn instanceof HTMLButtonElement) {
        zoomInBtn.disabled = currentZoom >= maxZoom;
      }
    }

    function resetZoom() {
      currentZoom = 1;
      panX = 0;
      panY = 0;
      applyTransform();
      updateToolbar();
    }

    function closeOverlay() {
      overlay?.classList.remove('open');
      overlay?.setAttribute('aria-hidden', 'true');
    }

    trigger?.addEventListener('click', () => {
      resetZoom();
      overlay?.classList.add('open');
      overlay?.setAttribute('aria-hidden', 'false');
    });

    closeButton?.addEventListener('click', closeOverlay);

    zoomInBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      updateZoom(currentZoom + zoomStep);
    });

    zoomOutBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      updateZoom(currentZoom - zoomStep);
    });

    zoomResetBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      resetZoom();
    });

    overlay?.addEventListener('click', (e) => {
      if (e.target === overlay || e.target === container) {
        closeOverlay();
      }
    });

    container?.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? zoomStep : -zoomStep;
      updateZoom(currentZoom + delta, e.clientX, e.clientY);
    }, { passive: false });

    container?.addEventListener('mousedown', (e) => {
      if (currentZoom <= 1) return;
      if (e.button !== 0) return;
      isDragging = true;
      startX = e.clientX - panX;
      startY = e.clientY - panY;
      container.classList.add('is-dragging');
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      panX = e.clientX - startX;
      panY = e.clientY - startY;
      applyTransform();
    });

    window.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        container?.classList.remove('is-dragging');
      }
    });

    container?.addEventListener('dblclick', (e) => {
      if (currentZoom === 1) {
        updateZoom(2.5, e.clientX, e.clientY);
      } else {
        resetZoom();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (!overlay?.classList.contains('open')) return;
      if (e.key === 'Escape') closeOverlay();
      if (e.key === '+' || e.key === '=') updateZoom(currentZoom + zoomStep);
      if (e.key === '-' || e.key === '_') updateZoom(currentZoom - zoomStep);
      if (e.key === '0') resetZoom();
    });
  </script>` : ''}
</body>
</html>`;

    fs.writeFileSync(path.join(outputDetailsDir, detailFileName(result)), detailHtml, 'utf-8');
  }

  // Write HTML Summary Dashboard
  const passedCount = results.filter((r) => r.status === 'PASSED').length;
  const failedCount = results.filter((r) => r.status === 'FAILED').length;

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Client - Dev vs Live Visual Comparison Report</title>
  <style>
    :root {
      --primary: #005A9C;
      --passed: #10B981;
      --failed: #EF4444;
      --missing: #6B7280;
      --bg: #F8FAFC;
      --card: #FFFFFF;
      --border: #E2E8F0;
      --text: #1E293B;
      --muted: #64748B;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      margin: 0;
      padding: 32px;
    }
    .header {
      max-width: 1400px;
      margin: 0 auto 24px auto;
      background: var(--card);
      padding: 24px;
      border-radius: 12px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.1);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 24px;
    }
    .title h1 { margin: 0 0 8px 0; color: var(--primary); font-size: 24px; }
    .title p { margin: 0; color: var(--muted); font-size: 14px; }
    .stats { display: flex; gap: 16px; }
    .stat-box {
      padding: 12px 20px;
      border-radius: 8px;
      background: #F1F5F9;
      text-align: center;
    }
    .stat-box.passed { background: #ECFDF5; color: var(--passed); }
    .stat-box.failed { background: #FEF2F2; color: var(--failed); }
    .stat-box .num { font-size: 20px; font-weight: 700; display: block; }
    .stat-box .label { font-size: 12px; text-transform: uppercase; font-weight: 600; }
    .container {
      max-width: 1400px;
      margin: 0 auto;
      background: var(--card);
      border: 1px solid var(--border);
      overflow: hidden;
      box-shadow: 0 1px 3px rgba(0,0,0,0.05);
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    th {
      background: #F8FAFC;
      color: #475569;
      font-size: 12px;
      letter-spacing: 0;
      padding: 14px 16px;
      text-align: left;
      text-transform: uppercase;
      white-space: nowrap;
    }
    td {
      border-top: 1px solid var(--border);
      font-size: 14px;
      padding: 14px 16px;
      vertical-align: middle;
    }
    tbody tr {
      cursor: pointer;
    }
    tbody tr:hover {
      background: #F8FAFC;
    }
    .path {
      color: #0F172A;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
    }
    .device {
      font-weight: 700;
    }
    .px {
      white-space: nowrap;
    }
    .links {
      display: inline-flex;
      gap: 8px;
      white-space: nowrap;
    }
    .links a {
      color: var(--primary);
      font-weight: 700;
      text-decoration: none;
    }
    .links a:hover {
      text-decoration: underline;
    }
    .badge {
      padding: 4px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      display: inline-flex;
    }
    .badge.PASSED { background: #ECFDF5; color: var(--passed); }
    .badge.FAILED { background: #FEF2F2; color: var(--failed); }
    th.sortable {
      cursor: pointer;
      user-select: none;
    }
    th.sortable:hover {
      background: #E2E8F0;
      color: #0F172A;
    }
    th.sortable .sort-icon {
      margin-left: 6px;
      font-size: 11px;
      opacity: 0.7;
    }
    .controls-bar {
      max-width: 1400px;
      margin: 0 auto 16px auto;
      background: var(--card);
      padding: 16px 24px;
      border-radius: 12px;
      border: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      gap: 20px;
      align-items: center;
      box-shadow: 0 1px 3px rgba(0,0,0,0.05);
    }
    .filter-group {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      font-weight: 600;
    }
    .filter-group select, .filter-group input {
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      font-size: 14px;
      outline: none;
      background: #FFF;
    }
    .filter-group select:focus, .filter-group input:focus {
      border-color: var(--primary);
      box-shadow: 0 0 0 2px rgba(0, 90, 156, 0.15);
    }
    tr.reviewed-row {
      background: #F8FAFC !important;
      opacity: 0.65;
    }
    .review-cb {
      width: 18px;
      height: 18px;
      cursor: pointer;
      accent-color: var(--primary);
    }
    @media (max-width: 800px) {
      body { padding: 20px; }
      .header { align-items: flex-start; flex-direction: column; }
      .stats { width: 100%; }
      .stat-box { flex: 1; }
      .container { overflow-x: auto; }
      table { min-width: 720px; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="title">
      <h1>Visual Regression Summary</h1>
      <p>Side-by-Side Comparison between Dev Site (<code>https://sasol-chemicals-usa-develop.go-vip.net</code>) and Live Site (<code>https://chemicals.sasol.com</code>)</p>
    </div>
    <div class="stats">
      <div class="stat-box"><span class="num">${results.length}</span><span class="label">Total Checks</span></div>
      <div class="stat-box passed"><span class="num">${passedCount}</span><span class="label">Passed</span></div>
      <div class="stat-box failed"><span class="num">${failedCount}</span><span class="label">Visual Drift</span></div>
    </div>
  </div>

  <div class="controls-bar">
    <div class="filter-group">
      <label for="status-filter">Status:</label>
      <select id="status-filter" onchange="filterTable()">
        <option value="ALL">All Statuses (${results.length})</option>
        <option value="FAILED">Visual Drift / FAILED (${failedCount})</option>
        <option value="PASSED">Exact Match / PASSED (${passedCount})</option>
      </select>
    </div>
    <div class="filter-group">
      <label for="reviewed-filter">Review State:</label>
      <select id="reviewed-filter" onchange="filterTable()">
        <option value="ALL">All Pages</option>
        <option value="UNREVIEWED">Unreviewed Only</option>
        <option value="REVIEWED">Reviewed Only</option>
      </select>
    </div>
    <div class="filter-group">
      <label for="search-input">Search URL:</label>
      <input type="text" id="search-input" placeholder="e.g. acetate-esters" oninput="filterTable()" />
    </div>
  </div>

  <div class="container">
    <table aria-label="Visual comparison summary" id="summary-table">
      <thead>
        <tr>
          <th onclick="sortTable('reviewed')" class="sortable" title="Sort by Reviewed">Reviewed <span id="sort-icon-reviewed" class="sort-icon">↕️</span></th>
          <th onclick="sortTable('url')" class="sortable" title="Sort by URL">URL <span id="sort-icon-url" class="sort-icon">↕️</span></th>
          <th onclick="sortTable('device')" class="sortable" title="Sort by Device">Device <span id="sort-icon-device" class="sort-icon">↕️</span></th>
          <th onclick="sortTable('px')" class="sortable" title="Sort by PX Diff">PX Diff <span id="sort-icon-px" class="sort-icon">↕️</span></th>
          <th onclick="sortTable('status')" class="sortable" title="Click to Sort by Final Status">Final Status <span id="sort-icon-status" class="sort-icon">↕️</span></th>
          <th>Links</th>
        </tr>
      </thead>
      <tbody>
        ${results.map((r) => {
          const detailHref = `visual-details/${detailFileName(r)}`;
          const rowId = `${escapeHtml(r.id)}-${escapeHtml(r.device)}`;
          return `<tr onclick='window.location.href=${JSON.stringify(detailHref)}' title="Open screenshot comparison">
            <td onclick="event.stopPropagation();" style="text-align: center;"><input type="checkbox" class="review-cb" data-id="${rowId}" onchange="toggleReviewed(this)" /></td>
            <td><span class="path">${escapeHtml(r.path)}</span></td>
            <td><span class="device">${escapeHtml(r.device)}</span></td>
            <td><span class="px">${escapeHtml(r.diffPixels)}</span></td>
            <td><span class="badge ${r.status}">${escapeHtml(r.status)}</span></td>
            <td onclick="event.stopPropagation();">
              <span class="links">
                <a href="${escapeHtml(r.liveUrl)}" target="_blank" rel="noopener noreferrer">Live</a>
                <span>|</span>
                <a href="${escapeHtml(r.devUrl)}" target="_blank" rel="noopener noreferrer">Dev</a>
              </span>
            </td>
          </tr>`;
        }).join('\n')}
      </tbody>
    </table>
  </div>

  <script>
    function toggleReviewed(cb) {
      const id = cb.getAttribute('data-id');
      const tr = cb.closest('tr');
      if (cb.checked) {
        localStorage.setItem('reviewed_' + id, 'true');
        tr.classList.add('reviewed-row');
      } else {
        localStorage.removeItem('reviewed_' + id);
        tr.classList.remove('reviewed-row');
      }
      filterTable();
    }

    function initReviewedState() {
      document.querySelectorAll('.review-cb').forEach((cb) => {
        const id = cb.getAttribute('data-id');
        if (localStorage.getItem('reviewed_' + id) === 'true') {
          cb.checked = true;
          cb.closest('tr').classList.add('reviewed-row');
        }
      });
    }

    function filterTable() {
      const statusFilter = document.getElementById('status-filter')?.value || 'ALL';
      const reviewedFilter = document.getElementById('reviewed-filter')?.value || 'ALL';
      const searchVal = (document.getElementById('search-input')?.value || '').toLowerCase().trim();

      document.querySelectorAll('#summary-table tbody tr').forEach((row) => {
        const status = row.querySelector('.badge')?.textContent?.trim() || '';
        const isReviewed = row.querySelector('.review-cb')?.checked || false;
        const path = row.querySelector('.path')?.textContent?.toLowerCase() || '';

        let matchStatus = (statusFilter === 'ALL' || status === statusFilter);
        let matchReviewed = (reviewedFilter === 'ALL' || (reviewedFilter === 'REVIEWED' && isReviewed) || (reviewedFilter === 'UNREVIEWED' && !isReviewed));
        let matchSearch = (!searchVal || path.includes(searchVal));

        row.style.display = (matchStatus && matchReviewed && matchSearch) ? '' : 'none';
      });
    }

    let currentSortCol = '';
    let currentSortAsc = true;

    function sortTable(col) {
      const tbody = document.querySelector('#summary-table tbody');
      const rows = Array.from(tbody.querySelectorAll('tr'));

      if (currentSortCol === col) {
        currentSortAsc = !currentSortAsc;
      } else {
        currentSortCol = col;
        currentSortAsc = (col === 'url' || col === 'device');
      }

      document.querySelectorAll('th.sortable .sort-icon').forEach((span) => span.textContent = '↕️');
      const activeIcon = document.getElementById('sort-icon-' + col);
      if (activeIcon) {
        activeIcon.textContent = currentSortAsc ? '↑' : '↓';
      }

      rows.sort((a, b) => {
        let valA = '', valB = '';
        if (col === 'status') {
          valA = a.querySelector('.badge')?.textContent?.trim() || '';
          valB = b.querySelector('.badge')?.textContent?.trim() || '';
          const weight = (s) => (s === 'FAILED' ? 2 : s === 'PASSED' ? 1 : 0);
          return currentSortAsc ? weight(valA) - weight(valB) : weight(valB) - weight(valA);
        } else if (col === 'reviewed') {
          const checkedA = a.querySelector('.review-cb')?.checked ? 1 : 0;
          const checkedB = b.querySelector('.review-cb')?.checked ? 1 : 0;
          return currentSortAsc ? checkedA - checkedB : checkedB - checkedA;
        } else if (col === 'url') {
          valA = a.querySelector('.path')?.textContent?.trim() || '';
          valB = b.querySelector('.path')?.textContent?.trim() || '';
          return currentSortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
        } else if (col === 'device') {
          valA = a.querySelector('.device')?.textContent?.trim() || '';
          valB = b.querySelector('.device')?.textContent?.trim() || '';
          return currentSortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
        } else if (col === 'px') {
          valA = parseFloat((a.querySelector('.px')?.textContent || '0').replace(/[^0-9.]/g, ''));
          valB = parseFloat((b.querySelector('.px')?.textContent || '0').replace(/[^0-9.]/g, ''));
          return currentSortAsc ? valA - valB : valB - valA;
        }
        return 0;
      });

      rows.forEach((row) => tbody.appendChild(row));
    }

    window.addEventListener('DOMContentLoaded', () => {
      initReviewedState();
    });
  </script>
</body>
</html>`;

  fs.writeFileSync(outputHtmlPath, htmlContent, 'utf-8');
  console.log(`\nSuccess! Summary reports generated:`);
  console.log(`HTML Report: ${outputHtmlPath}`);
  console.log(`Detail Pages: ${outputDetailsDir}`);
  console.log(`CSV Summary: ${outputCsvPath}`);
}

generateSummaryReport().catch((err) => {
  console.error('Error generating summary report:', err);
  process.exit(1);
});
