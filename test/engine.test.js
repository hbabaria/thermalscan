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
  close(t.solar, 20 * 163 * 0.25, 0.01, 'solar');
  close(t.glassTrans, 20 * 0.86 * 36.2, 0.01, 'glass transmission');
  close(t.wallTrans, 80 * 0.41 * 29, 0.01, 'wall transmission');
  close(t.roofTrans, 0, 0, 'no roof under conditioned floor');
  close(t.floorTrans, 0, 0, 'no floor gain over conditioned floor');
  close(t.roomSensibleSubtotal, 3857.085, 0.01, 'room sensible subtotal');
  close(t.roomLatentSubtotal, 371.616, 0.01, 'room latent subtotal');
  close(t.ersh, 4108.583, 0.01, 'ERSH');
  close(t.erlh, 408.924, 0.01, 'ERLH');
  close(t.outsideAirHeat, 731.158, 0.01, 'outside air heat');
  close(t.grandTotal, 5248.665, 0.01, 'grand total');
  close(t.tr, 5248.665 / 12000, 0.0001, 'TR');
  close(t.supplyCfm, 4108.583 / (1.08 * 18), 0.01, 'dehumidified CFM');
  assert.equal(t.recommendedTR, 0.75);
  assert.equal(r.warnings.length, 0);
});

test('outside air is counted exactly once', () => {
  const settings = { safetyFactor: 0 };
  const withOA = engine.calculateRoom(simpleRoom, { city: 'mumbai', settings });
  const noOA = engine.calculateRoom(simpleRoom, { city: 'mumbai', settings: { safetyFactor: 0, freshAirCfmPerPerson: 0 } });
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
  // Mumbai ΔT is 20 °F against 36.2 °F, so the west wall ETD drops from 29 to 12.8 °F.
  close(bom.lines.walls[0].td, 29 - 16.2, 1e-9);
  assert.ok(bom.totals.wallTrans < ahd.totals.wallTrans);
});

test('roof only counted when a roof is above, floor only over unconditioned space', () => {
  const top = engine.calculateRoom({ ...simpleRoom, above: 'roof_exposed', below: 'ground' }, { city: 'ahmedabad' });
  close(top.totals.roofTrans, 100 * 0.4 * 52, 0.01);
  assert.equal(top.totals.floorTrans, 0);
  const insulated = engine.calculateRoom({ ...simpleRoom, above: 'roof_insulated' }, { city: 'ahmedabad' });
  assert.ok(insulated.totals.roofTrans < top.totals.roofTrans, 'insulated roof gains less than bare RCC');
  const stilt = engine.calculateRoom({ ...simpleRoom, below: 'unconditioned' }, { city: 'ahmedabad' });
  close(stilt.totals.floorTrans, 100 * 0.4 * (36.2 - 5), 0.01);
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
