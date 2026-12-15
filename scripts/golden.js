#!/usr/bin/env node
'use strict';
// npm run golden                 check the golden files (same as the test)
// npm run golden -- --update     rewrite test/golden/<case>.json and .md
// npm run golden -- --pdf <dir>  also print each case's report to <dir>/<case>.pdf (needs Playwright)
const fs = require('fs');
const path = require('path');
const { buildAll } = require('../test/golden/golden.js');
const { renderReport } = require('../src/report.js');

const DIR = path.join(__dirname, '..', 'test', 'golden');
const args = process.argv.slice(2);
const update = args.includes('--update');
const pdfDir = args.includes('--pdf') ? args[args.indexOf('--pdf') + 1] : null;

(async () => {
  const cases = await buildAll();
  let stale = 0;
  for (const c of cases) {
    const jsonFile = path.join(DIR, `${c.name}.json`);
    const mdFile = path.join(DIR, `${c.name}.md`);
    const json = JSON.stringify(c.json, null, 1) + '\n';
    const same = fs.existsSync(jsonFile) && fs.readFileSync(jsonFile, 'utf8') === json && fs.readFileSync(mdFile, 'utf8') === c.md;
    if (update) {
      fs.writeFileSync(jsonFile, json);
      fs.writeFileSync(mdFile, c.md);
    }
    if (!same) stale++;
    console.log(`${same ? 'same   ' : update ? 'updated' : 'CHANGED'} ${c.name}: ${c.project.building.tr.toFixed(2)} TR`);
  }
  if (pdfDir) {
    const { chromium } = require('playwright');
    fs.mkdirSync(pdfDir, { recursive: true });
    const browser = await chromium.launch();
    const page = await browser.newPage();
    for (const c of cases) {
      await page.setContent(renderReport(c.project), { waitUntil: 'load' });
      const file = path.join(pdfDir, `${c.report || c.name}.pdf`);
      await page.pdf({ path: file, format: 'A4', printBackground: true });
      console.log(`printed ${file}`);
    }
    await browser.close();
  }
  if (stale && !update) {
    console.error(`${stale} golden case(s) changed. If the change is intended, run: npm run golden -- --update`);
    process.exit(1);
  }
})().catch((e) => { console.error(e); process.exit(1); });
