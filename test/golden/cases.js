'use strict';
// Golden cases: fixed inputs whose full results are kept in test/golden/<case>.json
// and .md. `npm test` fails on any change to them; `npm run golden -- --update`
// rewrites them after a change that is meant to move the numbers, so the
// diff of the .md files shows the change room by room in the pull request.
const path = require('path');
const engine = require('../../src/engine.js');
const pipeline = require('../../src/pipeline.js');
const { readPlans } = require('../../bin/plans.js');
const { sheetProject, fixture: sheet } = require('../support/reference-sheet.js');

const FIXTURES = path.join(__dirname, '..', 'fixtures');
const PLANS = ['ground', 'first', 'second'].map((f) => path.join(FIXTURES, `plan-${f}-floor.items.json`));
const names = require('../fixtures/reference-bungalow.names.json');

async function drawingsOnly(north) {
  const { rows } = await readPlans(PLANS);
  rows.forEach((r) => { r.height = 14.5; }); // the sheet's room height
  return {
    project: pipeline.buildProject(rows, { name: 'Reference bungalow (drawings only)', city: 'ahmedabad', north }),
    summary: { sheet, names, north },
  };
}

module.exports = [
  {
    name: 'reference-bungalow-sheet',
    about: 'The consultant sheet\'s own entries through the engine (shared/reference-bungalow-load-report.pdf).',
    report: 'reference-bungalow-load-report',
    build: async () => ({ project: engine.calculateProject(sheetProject()), summary: {} }),
  },
  {
    name: 'drawings-only-north-up',
    about: 'The three plans alone, as the page reads them, north at the top of the sheet, height 14.5 ft.',
    build: () => drawingsOnly('up'),
  },
  {
    name: 'drawings-only-north-down',
    about: 'The same with north at the bottom of the sheet.',
    build: () => drawingsOnly('down'),
  },
  {
    name: 'sample-two-rooms',
    about: 'Two rooms added by hand with assumed walls (shared/sample-cooling-load-report.pdf).',
    report: 'sample-cooling-load-report',
    build: async () => ({
      project: pipeline.buildProject([
        { include: true, name: 'Living Room', type: 'living', floor: 'ground', length: 28, width: 24, height: 14.5, occupants: 11, equipmentWatts: 200, facing: 'west', windowToWallRatio: 0.3, above: 'auto' },
        { include: true, name: 'Bedroom', type: 'bedroom', floor: 'first', length: 16, width: 14, height: 14.5, occupants: 2, equipmentWatts: 100, facing: 'west', windowToWallRatio: 0.2, above: 'auto' },
      ], { name: 'Cooling load calculation', city: 'ahmedabad' }),
      summary: {},
    }),
  },
];
