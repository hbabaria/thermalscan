'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/engine.js');

const close = (actual, expected, tol = 0.5, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg || ''} expected ${expected}, got ${actual}`);

// A 10 × 10 × 10 ft room in Ahmedabad with one external west wall and 20 ft² of west glass.
const simpleRoom = {
  name: 'Test room',
  length: 10, width: 10, height: 10,
  occupants: 2,
  equipmentWatts: 100,
  walls: [
    { orientation: 'west', length: 10, type: 'exterior' },
    { length: 10, type: 'partition_conditioned' },
    { length: 10, type: 'partition_conditioned' },
    { length: 10, type: 'partition_conditioned' },
  ],
  windows: [{ orientation: 'west', area: 20 }],
  above: 'conditioned',
  below: 'conditioned',
};

test('hand-checked E-20 style room sheet (Ahmedabad)', () => {
  const r = engine.calculateRoom(simpleRoom, { city: 'ahmedabad' });
  const t = r.totals;
  // Design: 113 °F outside, 75 °F inside, ΔT 38 °F, 18.36 gr/lb, BF 0.1, ADP 52 °F, 5% safety.
  close(t.solar, 20 * 163 * 0.25, 0.01, 'solar');
  close(t.glassTrans, 20 * 0.86 * 38, 0.01, 'glass transmission');
  close(t.wallTrans, 80 * 0.41 * 29, 0.01, 'wall transmission');
  close(t.roofTrans + t.ceilingTrans + t.floorTrans, 0, 0, 'no roof, ceiling or floor gain between conditioned floors');
  const infCfm = (100 * 10 * 0.2) / 60;
  const oaCfm = 2 * 7.5 + 100 * 0.06;
  const sensible = 815 + 653.6 + 951.2 + infCfm * 1.08 * 38 + oaCfm * 1.08 * 38 * 0.1 + 2 * 285 + 100 * 3.413 * 1.25 + 100 * 3.413;
  const latent = infCfm * 0.68 * 18.36 + oaCfm * 0.68 * 18.36 * 0.1 + 2 * 165;
  const oaHeat = oaCfm * (1.08 * 38 + 0.68 * 18.36) * 0.9 * 1.05;
  close(t.roomSensibleSubtotal, sensible, 0.01, 'room sensible subtotal');
  close(t.roomLatentSubtotal, latent, 0.01, 'room latent subtotal');
  close(t.ersh, sensible * 1.05, 0.01, 'ERSH');
  close(t.erlh, latent * 1.05, 0.01, 'ERLH');
  close(t.outsideAirHeat, oaHeat, 0.01, 'outside air heat');
  close(t.grandTotal, (sensible + latent) * 1.05 + oaHeat, 0.01, 'grand total');
  close(t.dehumidifiedRise, 0.9 * (75 - 52), 1e-9, 'dehumidified rise');
  close(t.supplyCfm, t.ersh / (1.08 * 20.7), 0.01, 'dehumidified CFM');
  assert.equal(t.recommendedTR, 0.75);
  assert.equal(r.warnings.length, 0);
});

test('outside air is counted exactly once', () => {
  const settings = { safetyFactor: 0 };
  const withOA = engine.calculateRoom(simpleRoom, { city: 'mumbai', settings });
  const noOA = engine.calculateRoom(simpleRoom, { city: 'mumbai', settings: { safetyFactor: 0, freshAirCfmPerPerson: 0, freshAirCfmPerSqft: 0 } });
  const oa = withOA.air.outsideAir;
  close(withOA.totals.grandTotal - noOA.totals.grandTotal, oa.sensible + oa.latent, 1e-6);
});

test('every city gives finite, non-negative loads', () => {
  for (const city of Object.keys(engine.CLIMATE)) {
    const r = engine.calculateRoom({ ...simpleRoom, above: 'roof_exposed', below: 'unconditioned' }, { city });
    for (const [k, v] of Object.entries(r.totals)) {
      assert.ok(Number.isFinite(v), `${city} ${k} is ${v}`);
      assert.ok(v >= 0, `${city} ${k} is negative (${v})`);
    }
  }
});

test('Darjeeling (outside cooler than inside) gives no conduction and a warning', () => {
  const r = engine.calculateRoom(simpleRoom, { city: 'darjeeling' });
  assert.equal(r.conditions.deltaT, 0);
  assert.equal(r.totals.glassTrans, 0);
  assert.equal(r.totals.wallTrans, 0);
  assert.ok(r.warnings.some((w) => /Darjeeling/.test(w)));
});

test('city changes wall ETD, not just air loads', () => {
  const ahd = engine.calculateRoom(simpleRoom, { city: 'ahmedabad' });
  const bom = engine.calculateRoom(simpleRoom, { city: 'mumbai' });
  // Mumbai ΔT is 20 °F against 38 °F, so the west wall ETD drops from 29 to 11 °F.
  close(bom.lines.walls[0].td, 29 - 18, 1e-9);
  assert.ok(bom.totals.wallTrans < ahd.totals.wallTrans);
});

test('roof only on top floors; floor gain on ground or over unconditioned space', () => {
  const top = engine.calculateRoom({ ...simpleRoom, above: 'roof_exposed' }, { city: 'ahmedabad' });
  close(top.totals.roofTrans, 100 * 0.4 * 52, 0.01);
  assert.equal(top.totals.floorTrans, 0);
  const insulated = engine.calculateRoom({ ...simpleRoom, above: 'roof_insulated' }, { city: 'ahmedabad' });
  assert.ok(insulated.totals.roofTrans < top.totals.roofTrans, 'insulated roof gains less than bare RCC');
  // The consultant sheet takes slab on ground and floors over unconditioned space at ΔT − 5 °F.
  for (const below of ['ground', 'unconditioned']) {
    const r = engine.calculateRoom({ ...simpleRoom, below }, { city: 'ahmedabad' });
    close(r.totals.floorTrans, 100 * 0.4 * 33, 0.01, below);
  }
  const under = engine.calculateRoom({ ...simpleRoom, above: 'unconditioned' }, { city: 'ahmedabad' });
  close(under.totals.ceilingTrans, 100 * 0.4 * 33, 0.01);
});

test('each external wall uses its own orientation', () => {
  const r = engine.calculateRoom({
    ...simpleRoom,
    walls: [
      { orientation: 'north', length: 10, type: 'exterior' },
      { orientation: 'west', length: 10, type: 'exterior' },
    ],
    windows: [],
  }, { city: 'ahmedabad' });
  const byLabel = Object.fromEntries(r.lines.walls.map((l) => [l.label, l]));
  close(byLabel['Wall – north'].btuh, 100 * 0.41 * 21, 0.01);
  close(byLabel['Wall – west'].btuh, 100 * 0.41 * 29, 0.01);
});

test('missing walls fall back to an assumed corner room and say so', () => {
  const r = engine.calculateRoom({ name: 'Bedroom', length: 14, width: 12, height: 10, occupants: 2 }, { city: 'pune' });
  assert.equal(r.assumedEnvelope, true);
  assert.deepEqual(r.lines.walls.map((l) => l.label).sort(), ['Wall – south', 'Wall – west']);
  assert.ok(r.warnings.some((w) => /assumed/.test(w)));
});

test('bad input is rejected with a clear message', () => {
  assert.throws(() => engine.calculateRoom({ ...simpleRoom, length: 0 }, {}), /length must be greater than zero/);
  assert.throws(() => engine.calculateRoom(simpleRoom, { city: 'atlantis' }), /City: unknown value "atlantis"/);
  assert.throws(() => engine.calculateRoom({ ...simpleRoom, windows: [{ orientation: 'up', area: 5 }] }, {}), /unknown orientation/);
});

test('project totals add up by floor and building', () => {
  const p = engine.calculateProject({
    name: 'Two rooms',
    city: 'ahmedabad',
    rooms: [
      { ...simpleRoom, name: 'A', floor: 'Ground Floor' },
      { ...simpleRoom, name: 'B', floor: 'First Floor', above: 'roof_exposed' },
    ],
  });
  const sum = p.rooms.reduce((t, r) => t + r.totals.grandTotal, 0);
  close(p.building.grandTotal, sum, 1e-6);
  assert.equal(p.floors['Ground Floor'].rooms, 1);
  assert.equal(p.floors['First Floor'].rooms, 1);
  assert.ok(p.floors['First Floor'].grandTotal > p.floors['Ground Floor'].grandTotal);
});

test('standard equipment sizes round up', () => {
  assert.equal(engine.recommendTR(0.5), 0.75);
  assert.equal(engine.recommendTR(1.01), 1.5);
  assert.equal(engine.recommendTR(6.73), 7.5);
  assert.equal(engine.recommendTR(31), 35);
});
