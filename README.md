# Visual Regression & Style Verification Framework

Welcome to the **Automated Visual & Structural Regression Testing Framework**. This framework is built using **Playwright** and **TypeScript** to perform dual-context visual regression, typography verification, layout drift detection, and structural comparison between the production live website and the development environment across multiple pages.

## Features

- **Dual-Context Visual Regression**: Automatically navigates the live and dev sites simultaneously to capture baseline snapshots and run strict pixel-by-pixel regression tests.
- **Dynamic Dataset Parsing**: Driven by a CSV file (`product-pages.csv`) containing the source-of-truth mapping for all product page pairs.
- **Structural DOM & Computed Style Comparison**: Inspects browser computed styles (typography, table spacing, borders) to isolate precise CSS discrepancies, rather than just relying on screenshots.
- **Smart Cookie Consent Mitigation**: Actively handles and dismisses OneTrust/GDPR cookie banners across environments to prevent layout shifts and noise in screenshots.
- **Automated Reporting**: Generates a self-contained, interactive HTML dashboard and an executive CSV summary to easily review diff ratios, pixel mismatches, and visual diff images.

## Project Structure

This project follows a strict Page Object Model (POM) architecture:

- `tests/pages/`: Contains the POM classes, including `BasePage.ts` (abstract base with global hooks) and `DynamicWordPressPage.ts` (DOM/Style verification engine).
- `tests/desktop/`: Desktop-specific visual regression specs (`1280x800`).
- `tests/mobile/`: Mobile-specific visual regression specs (`393x852`, simulating Pixel 5 / iPhone 13 Pro).
- `scripts/`: Reporting utilities and local dashboard server (`generate-summary-report.ts`, `server.js`).
- `test-results/` & `*-snapshots/`: Directories for generated baseline images and diff output artifacts.

## Setup & Configuration

Configure the framework using a `.env` file at the root.

| Variable | Example | Description |
| :--- | :--- | :--- |
| `VISUAL_MODE` | `dual-context` | Launches separate contexts to simultaneously navigate Live and Dev sites. |
| `VISUAL_MAX_DIFF_PIXELS` | `50` | Strict absolute pixel difference threshold for visual drift. |
| `VISUAL_THRESHOLD_RATIO` | `0.001` | Strict fractional mismatch ratio (0.1% allowable deviation). |
| `HTTP_AUTH_USER` / `PASSWORD` | - | Basic auth credentials for dev server access if required. |

## How to Run the Tests

Here are the primary commands for operating the framework:

### 1. Generate Golden Baselines (Phase 1)
To capture fresh baseline screenshots from the Production site (purges old ones first):
```bash
rm -f tests/desktop/*-snapshots/*.png tests/mobile/*-snapshots/*.png
npm run update-snapshots
```

### 2. Run the Regression Suite (Phase 2)
To run all 138 dual-context checks, comparing the Dev site against the Live baselines:
```bash
npm test
```

### 3. Generate Reports
To compile the test results into `visual-summary.html` and `visual-summary.csv`:
```bash
npm run summary-report
```

### 4. End-to-End Clean Pipeline
To run everything in one go:
```bash
rm -f tests/desktop/*-snapshots/*.png tests/mobile/*-snapshots/*.png && npm run update-snapshots && npm test && npm run summary-report
```

### 5. View Results
To view the generated HTML dashboard, start the local server:
```bash
node scripts/server.js
```
Then open `http://localhost:8080/visual-summary.html` in your browser.

To use the interactive Playwright UI for debugging:
```bash
npx playwright test --ui
```

---
*Built for Quality Assurance Automation.*
