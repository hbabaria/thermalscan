#!/usr/bin/env node
/*
 * ThermalScan from the command line: the same drawing -> review rows ->
 * engine -> report path as the page, without a browser.
 *
 *   node bin/thermalscan.js run <plan>... [options]
 *
 * A plan is a PDF floor plan (needs `npm install` for pdfjs-dist) or a fixture
 * pair given by its `.items.json` file (text items), with the matching
 * `.segments.json` (CAD lines) beside it when there is one. The floor comes
 * from the file name, as on the page ("Ground Floor.pdf", "plan-first-floor").
 *
 * Options
 *   --city <key>         climate city (default ahmedabad)
 *   --north <side>       where north is on the sheet: up, upright, right, ... (default: north arrow, else up)
 *   --height <ft>        room height for every row (default 12, as on the page)
 *   --name <text>        project name
 *   --compare <sheet>    consultant sheet fixture (e.g. test/fixtures/reference-bungalow.json)
 *   --names <map>        which plan room is which sheet room (default: <sheet>.names.json beside it)
 *   --out <dir>          write rows.json, project.json, report.html and summary.md there
 *   --render             also save report.pdf and report.png (needs Playwright with Chromium)
 *
 * Prints the summary table to stdout. Exit code 1 on bad input.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const pipeline = require('../src/pipeline.js');
const { renderReport } = require('../src/report.js');
const { summarise } = require('../src/summary.js');
const { readPlans } = require('./plans.js');

const USAGE = 'Usage: node bin/thermalscan.js run <plan.pdf | plan.items.json>... [--city ahmedabad] [--north up] [--height 12] [--compare sheet.json] [--out dir] [--render]';

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { plans: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--render') opts.render = true;
    else if (a.startsWith('--')) {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = value;
      i++;
    } else opts.plans.push(a);
  }
  return { command, opts };
}

async function render(outDir) {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch (e) {
    throw new Error('--render needs Playwright with Chromium (npm install playwright && npx playwright install chromium)');
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
  await page.goto('file://' + path.resolve(outDir, 'report.html'));
  await page.pdf({ path: path.join(outDir, 'report.pdf'), format: 'A4', printBackground: true });
  await page.screenshot({ path: path.join(outDir, 'report.png') });
  await browser.close();
}

async function run(opts) {
  if (!opts.plans.length) throw new Error(USAGE);
  const { rows, north } = await readPlans(opts.plans);
  if (opts.height !== undefined) {
    const h = Number(opts.height);
    if (!(h > 0)) throw new Error(`--height must be a positive number of feet (got ${opts.height})`);
    rows.forEach((r) => { r.height = h; });
  }
  const options = { name: opts.name, city: opts.city, north: opts.north || north || 'up' };
  const project = pipeline.buildProject(rows, options);
  let sheet = null;
  let names = null;
  if (opts.compare) {
    sheet = JSON.parse(fs.readFileSync(opts.compare, 'utf8'));
    const namesFile = opts.names || opts.compare.replace(/\.json$/, '.names.json');
    names = JSON.parse(fs.readFileSync(namesFile, 'utf8'));
  }
  const summary = summarise(project, { sheet, names, north: options.north });
  process.stdout.write(summary + '\n');
  if (opts.out) {
    fs.mkdirSync(opts.out, { recursive: true });
    const plainRows = rows.map(({ envelope, ...r }) => ({ ...r, envelope: envelope || null }));
    fs.writeFileSync(path.join(opts.out, 'rows.json'), JSON.stringify(plainRows, null, 1) + '\n');
    fs.writeFileSync(path.join(opts.out, 'project.json'), JSON.stringify(project, null, 1) + '\n');
    fs.writeFileSync(path.join(opts.out, 'report.html'), renderReport(project));
    fs.writeFileSync(path.join(opts.out, 'summary.md'), summary + '\n');
    if (opts.render) await render(opts.out);
    process.stderr.write(`Wrote ${['rows.json', 'project.json', 'report.html', 'summary.md'].concat(opts.render ? ['report.pdf', 'report.png'] : []).join(', ')} to ${opts.out}\n`);
  } else if (opts.render) {
    throw new Error('--render needs --out <dir>');
  }
}

async function main() {
  const { command, opts } = parseArgs(process.argv.slice(2));
  if (command !== 'run') throw new Error(USAGE);
  await run(opts);
}

main().catch((err) => {
  process.stderr.write(`thermalscan: ${err.message}\n`);
  process.exit(1);
});
