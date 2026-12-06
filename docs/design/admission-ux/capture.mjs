#!/usr/bin/env node
// Renders docs/design/admission-ux/prototype.html headless, writes one PNG sheet per theme and
// surface, and measures the text contrast of every element marked data-measure with the e2e
// suite's own method (src/test/e2e/contrast.js), in every theme and with every accent swatch.
// Design artefact tooling: ships nowhere. Run from the repo root after `npm ci`:
//   node docs/design/admission-ux/capture.mjs            # PNGs + contrast table
//   node docs/design/admission-ux/capture.mjs --no-png   # contrast table only
// Exits 1 when any measured pair is under 4.5:1, or when nothing was measured.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const { measureContrast } = require(path.join(ROOT, 'src/test/e2e/contrast.js'));
// ADM_PROTO points the check at another copy (used to show it fails on a bad pair).
const PROTO = pathToFileURL(process.env.ADM_PROTO || path.join(HERE, 'prototype.html')).href;
const THEMES = ['cobalt', 'nebula', 'carbon'];
const SURFACES = ['spa', 'embed'];
const ACCENTS = ['#8b5cf6', '#a78bfa', '#3b82f6', '#22d3ee', '#10b981', '#ec4899'];
const MIN = 4.5;

async function open(page, query) {
  await page.goto(`${PROTO}?sheet=1&${query}`);
  await page.evaluate(() => document.fonts.ready);
}

async function main() {
  const png = !process.argv.includes('--no-png');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1800, height: 900 }, deviceScaleFactor: 1 });
    const shots = [];
    if (png) {
      for (const surface of SURFACES) {
        for (const theme of THEMES) {
          await open(page, `surface=${surface}&theme=${theme}`);
          const file = path.join(HERE, `sheet-${surface}-${theme}.png`);
          await page.screenshot({ path: file, fullPage: true });
          shots.push(path.relative(ROOT, file));
        }
      }
    }
    // worst[theme][what] = lowest ratio over surfaces, states and accents
    const worst = {};
    let measured = 0;
    for (const theme of THEMES) {
      worst[theme] = {};
      for (const surface of SURFACES) {
        for (const accent of ACCENTS) {
          await open(page, `surface=${surface}&theme=${theme}&accent=${encodeURIComponent(accent)}`);
          const rows = await page.evaluate(`(${measureContrast.toString()})(
            Array.from(document.querySelectorAll('[data-measure]')).map((el) => ({ what: el.dataset.measure, el })))`);
          for (const r of rows) {
            measured++;
            const key = r.what;
            const prev = worst[theme][key];
            if (!prev || r.ratio < prev.ratio) worst[theme][key] = { ...r, surface, accent };
          }
        }
      }
    }
    if (measured === 0) throw new Error('No element was measured: check the data-measure markers in prototype.html.');
    const whats = [...new Set(THEMES.flatMap((t) => Object.keys(worst[t])))].sort();
    const lines = ['| Text | ' + THEMES.join(' | ') + ' |', '|---|' + THEMES.map(() => '---').join('|') + '|'];
    let failures = 0;
    for (const what of whats) {
      const cells = THEMES.map((t) => {
        const w = worst[t][what];
        if (!w) return 'n/a';
        if (w.ratio < MIN) failures++;
        return `${w.ratio.toFixed(2)}${w.ratio < MIN ? ' FAIL' : ''}`;
      });
      lines.push(`| ${what} | ${cells.join(' | ')} |`);
    }
    process.stdout.write(lines.join('\n') + `\n\n${measured} measurements, ${failures} under ${MIN}:1.\n`);
    if (shots.length) process.stdout.write(shots.map((s) => `wrote ${s}`).join('\n') + '\n');
    if (failures) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => { process.stderr.write(`capture failed: ${err.message}\nRun \`npm ci\` and \`npx playwright install chromium\` first.\n`); process.exit(1); });
}
