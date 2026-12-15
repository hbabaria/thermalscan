'use strict';
// Checks the engine against a consultant's E-20 heat load sheet for an 18-room
// bungalow in Ahmedabad. The fixture holds the sheet's own entries (glass,
// walls, partitions, roof, air quantities) and its results.
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/engine.js');
const { fixture, KNOWN, sheetRoom: toRoom } = require('./support/reference-sheet.js');

for (const r of fixture.rooms) {
  test(`sheet ${r.sheet}: ${r.name}`, () => {
    const result = engine.calculateRoom(toRoom(r), { city: fixture.city, settings: fixture.settings });
    const tols = (KNOWN[r.sheet] || {}).tolerance || {};
    for (const key of ['ersh', 'erlh', 'outsideAirHeat', 'grandTotal', 'supplyCfm']) {
      const tol = tols[key] ?? tols.all ?? 0.001;
      const expected = r.expected[key];
      const actual = result.totals[key];
      const rel = Math.abs(actual - expected) / Math.max(1, expected);
      assert.ok(rel <= tol, `${key}: sheet ${expected.toFixed(1)}, engine ${actual.toFixed(1)} (${(rel * 100).toFixed(2)}%)`);
    }
  });
}

test('building total matches the sheet', () => {
  const p = engine.calculateProject({ city: fixture.city, settings: fixture.settings, rooms: fixture.rooms.map(toRoom) });
  const sheetTR = fixture.rooms.reduce((t, r) => t + r.expected.tr, 0);
  assert.ok(Math.abs(p.building.tr - sheetTR) / sheetTR < 0.002, `engine ${p.building.tr.toFixed(2)} TR, sheet ${sheetTR.toFixed(2)} TR`);
});
