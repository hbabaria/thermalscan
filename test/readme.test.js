'use strict';
// The README's table of default assumptions is written by hand. This test reads
// every number in it and checks it against the engine, so the table cannot drift.
// A new row needs an entry here; prose-only rows map to null.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const e = require('../src/engine.js');

const S = e.DEFAULT_SETTINGS;
const sgf = e.SOLAR_GAIN_FACTOR;
const EXPECTED = {
  'Outside design (Ahmedabad)': [e.CLIMATE.ahmedabad.outsideDBT, e.CLIMATE.ahmedabad.moistureDiff],
  'Inside design': [S.insideDBT, S.insideRH],
  'Design hour': null,
  'Glass solar gain factor': [sgf.north, sgf.east, sgf.southwest, sgf.west, sgf.northwest],
  'Glass shading factor': [e.GLASS_SHADING.clear_with_blinds, e.GLASS_SHADING.clear_bare, e.GLASS_SHADING.low_e],
  'Wall / roof ETD': [e.CLIMATE.ahmedabad.outsideDBT - S.insideDBT],
  'U-values': [e.U.wall.exposed_brick, e.U.glass, e.U.partition, e.U.slab, e.U.roof.roof_insulated],
  'Adjacent unconditioned spaces, slab on ground': [e.UNCONDITIONED_OFFSET],
  People: [S.peopleSensible, S.peopleLatent],
  Lighting: [S.lightingWattsPerSqft, S.lightingFactor],
  'Outside air / infiltration': [S.freshAirCfmPerPerson, S.freshAirCfmPerSqft, S.infiltrationACH],
  'Bypass factor / ADP': [S.bypassFactor, S.adp],
  'Kitchen cooking equipment': [S.kitchenSensibleShare * 100, (1 - S.kitchenSensibleShare) * 100],
  'Safety factor': [S.safetyFactor * 100],
};

function readmeRows() {
  const text = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const table = text.slice(text.indexOf('| Item | Default |'));
  return table.split('\n').slice(2).filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
}

test('README default assumptions match the engine', () => {
  const rows = readmeRows();
  assert.ok(rows.length >= Object.keys(EXPECTED).length, 'README table not found');
  for (const [item, value] of rows) {
    assert.ok(item in EXPECTED, `README row "${item}" is not checked; add it to test/readme.test.js`);
    if (EXPECTED[item] === null) continue;
    const numbers = (value.match(/\d+(\.\d+)?/g) || []).map(Number);
    assert.deepEqual(numbers, EXPECTED[item].map((n) => +n.toFixed(4)), `README "${item}": ${value}`);
  }
});

test('the solar factors the README groups together are equal', () => {
  assert.deepEqual([sgf.northeast, sgf.southeast, sgf.south], [sgf.east, sgf.east, sgf.east]);
});
