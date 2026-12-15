'use strict';
// Reads floor plans in Node for the command line tool and the golden tests:
// PDFs through pdf.js (text layer and CAD lines, no OCR) or fixture pairs
// (<name>.items.json with <name>.segments.json beside it).
const fs = require('fs');
const path = require('path');
const pipeline = require('../src/pipeline.js');
const drawing = require('../src/drawing.js');

/** Pages of a fixture pair, in the shape src/reader.js gives for a PDF. */
function fixturePages(itemsFile) {
  const items = JSON.parse(fs.readFileSync(itemsFile, 'utf8'));
  const segFile = itemsFile.replace(/\.items\.json$/, '.segments.json');
  let segments = [];
  if (fs.existsSync(segFile)) {
    segments = JSON.parse(fs.readFileSync(segFile, 'utf8')).segments.map(([x1, y1, x2, y2, layer]) => ({ x1, y1, x2, y2, layer }));
  }
  return [{ passes: [items], ocr: false, segments }];
}

/** Pages of a PDF, read with pdf.js in Node (text layer and CAD lines; no OCR). */
async function pdfPages(file) {
  let pdfjs;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (e) {
    throw new Error(`Reading PDFs needs pdfjs-dist: run "npm install" first (${e.code || e.message})`);
  }
  const pdfgeom = require('../src/pdfgeom.js');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const items = drawing.fromPdfTextContent(await page.getTextContent(), viewport);
    if (drawing.needsOcr(items)) {
      process.stderr.write(`${path.basename(file)} page ${i}: no text layer; scanned pages need OCR, which only the page does. Skipped.\n`);
      continue;
    }
    let segments = [];
    const warnings = [];
    try {
      segments = await pdfgeom.extractSegments(pdf, page, pdfjs.OPS);
    } catch (e) {
      // As on the page: rooms still come from the text; say why walls and glass will be assumed.
      warnings.push(`page ${i}: could not read wall and window lines (${e.message})`);
    }
    pages.push({ passes: [items], ocr: false, segments, warnings });
  }
  return pages;
}

async function readPlans(files) {
  const rows = [];
  const plans = [];
  let north = null;
  for (const file of files) {
    if (!fs.existsSync(file)) throw new Error(`No such file: ${file}`);
    let pages;
    if (/\.pdf$/i.test(file)) pages = await pdfPages(file);
    else if (/\.items\.json$/i.test(file)) pages = fixturePages(file);
    else throw new Error(`${file}: give a .pdf or a .items.json fixture`);
    const result = pipeline.fromPages(pages, path.basename(file));
    result.warnings.forEach((w) => process.stderr.write(`${path.basename(file)}: ${w}\n`));
    rows.push(...result.rooms);
    plans.push(...result.plans);
    north = north || result.north;
  }
  pipeline.stackFloors(plans, rows);
  return { rows, north };
}

module.exports = { fixturePages, pdfPages, readPlans };
