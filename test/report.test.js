'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/engine.js');
const { renderReport } = require('../src/report.js');

const project = engine.calculateProject({
  name: 'Bungalow <test>',
  city: 'ahmedabad',
  rooms: [
    { name: 'Living', floor: 'Ground Floor', length: 28, width: 24, height: 14.5, occupants: 10, equipmentWatts: 200 },
    {
      name: 'Master Bedroom', floor: 'First Floor', length: 16, width: 14, height: 12, occupants: 2, equipmentWatts: 100,
      walls: [{ orientation: 'south', length: 16, type: 'exterior' }, { length: 14, type: 'partition_unconditioned' }],
      windows: [{ orientation: 'south', area: 40 }],
      above: 'roof_exposed',
    },
  ],
});

test('report has summary, one sheet per room and design basis', () => {
  const html = renderReport(project, { date: '2026-12-07' });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /Building summary/);
  assert.equal((html.match(/class="sheet"/g) || []).length, 3); // 2 rooms + design basis
  assert.match(html, /Effective room sensible heat \(ERSH\)/);
  assert.match(html, /GRAND TOTAL HEAT/);
  assert.match(html, /Design basis/);
  assert.match(html, /Roof – exposed RCC/);
});

test('report escapes user text', () => {
  const html = renderReport(project);
  assert.ok(html.includes('Bungalow &lt;test&gt;'));
  assert.ok(!html.includes('Bungalow <test>'));
});

test('report flags assumed envelopes', () => {
  const html = renderReport(project);
  assert.match(html, /Assumed – check against drawing/);
  assert.match(html, /Points to check/);
});

test('report shows building total that matches the engine', () => {
  const html = renderReport(project);
  assert.ok(html.includes(`${project.building.tr.toFixed(2)} TR`));
});
