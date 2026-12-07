'use strict';
// Outside walls, glass and what is above each room, read from the wall and
// window layers of the reference bungalow's CAD plans (geometry only; the
// title block and all text other than room labels are left out).
const test = require('node:test');
const assert = require('node:assert/strict');
const drawing = require('../src/drawing.js');
const envelope = require('../src/envelope.js');
const engine = require('../src/engine.js');
const reference = require('./fixtures/reference-bungalow.json');

const FLOORS = ['ground', 'first', 'second'];

function loadPlan(floor) {
  const items = require(`./fixtures/plan-${floor}-floor.items.json`);
  const { segments } = require(`./fixtures/plan-${floor}-floor.segments.json`);
  return {
    floor,
    items,
    segments: segments.map(([x1, y1, x2, y2, layer]) => ({ x1, y1, x2, y2, layer })),
    rooms: drawing.extractRooms(items).rooms,
  };
}
const plans = FLOORS.map(loadPlan);

function analyse(plan, north) {
  return envelope.analyse(plan.rooms, plan.segments, { north });
}
function sidesOf(plan, name, north) {
  const a = analyse(plan, north);
  const index = plan.rooms.findIndex((r) => r.name === name);
  return a.rooms.find((r) => r.index === index);
}

test('compass from the side of the sheet and the north setting', () => {
  assert.equal(envelope.compassOf('up', 'up'), 'north');
  assert.equal(envelope.compassOf('left', 'up'), 'west');
  assert.equal(envelope.compassOf('up', 'down'), 'south');
  assert.equal(envelope.compassOf('right', 'right'), 'north');
  assert.equal(envelope.compassOf('up', 'upright'), 'northwest');
  assert.equal(envelope.compassOf('down', 90), 'east');
});

test('engine walls and windows from analysed sides', () => {
  const room = { sides: [
    { side: 'up', orientation: 'north', lengthFt: 20, glassFt: 12, external: true },
    { side: 'right', orientation: 'east', lengthFt: 15, glassFt: 3, external: true },
    { side: 'down', orientation: 'south', lengthFt: 20, glassFt: 0, external: false },
    { side: 'left', orientation: 'west', lengthFt: 15, glassFt: 1, external: true },
  ] };
  const env = envelope.toEngineEnvelope(room, 12);
  assert.deepEqual(env.walls.map((w) => w.type), ['exterior', 'exterior', 'partition_unconditioned', 'exterior']);
  // 12 ft run: glazed wall 9.5 ft high; 3 ft run: a 4 ft high window; 1 ft: ignored.
  assert.deepEqual(env.windows, [{ orientation: 'north', area: 114 }, { orientation: 'east', area: 12 }]);
  // The north setting turns the sides to the compass.
  assert.equal(envelope.toEngineEnvelope(room, 12, { north: 'down' }).windows[0].orientation, 'south');
});

test('every air-conditioned room on the three plans gets its outline and drawing scale', () => {
  const expectedScale = { ground: 5.08, first: 6.83, second: 6.77 };
  plans.forEach((plan) => {
    const a = analyse(plan);
    assert.ok(a.layered, plan.floor);
    assert.ok(Math.abs(a.scale - expectedScale[plan.floor]) < 0.1, `${plan.floor} scale ${a.scale}`);
    plan.rooms.filter((r) => r.conditioned).forEach((r) => {
      assert.ok(a.rooms.some((x) => plan.rooms[x.index] === r), `${plan.floor}: ${r.name} not analysed`);
    });
  });
});

test('glass and outside walls match what is drawn', () => {
  const [, first, second] = plans;
  // Corner bedroom glazed on three sides (consultant: 389.5 ft² of glass).
  const d2 = sidesOf(first, 'Daughter Bedroom 2');
  assert.equal(d2.sides.filter((s) => s.external).length, 4);
  const d2Glass = envelope.toEngineEnvelope(d2, 14.5).windows.reduce((s, w) => s + w.area, 0);
  assert.ok(d2Glass > 350 && d2Glass < 550, `glass ${d2Glass}`);
  // Bedroom 1 (consultant: 190 ft²).
  const d1 = envelope.toEngineEnvelope(sidesOf(first, 'Daughter Bedroom 1'), 14.5).windows.reduce((s, w) => s + w.area, 0);
  assert.ok(Math.abs(d1 - 190) < 20, `glass ${d1}`);
  // Home theatre has no windows (consultant: 0 ft²) apart from a small vent.
  const ht = envelope.toEngineEnvelope(sidesOf(second, 'Home Theatre'), 14.5).windows.reduce((s, w) => s + w.area, 0);
  assert.ok(ht < 30, `glass ${ht}`);
});

test('floors line up through their walls and columns', () => {
  const pts = plans.map((p) => envelope.anchorPoints(p.segments, analyse(p).scale));
  const shift = envelope.alignFloors(pts[0], pts[1]);
  assert.ok(shift, 'ground and first floors not lined up');
  assert.ok(Math.abs(shift.dx + 2) <= 1 && Math.abs(shift.dy - 21) <= 1, JSON.stringify(shift));
  assert.equal(envelope.alignFloors(pts[0], []), null);
});

function stacked() {
  const input = plans.map((p, level) => {
    const a = analyse(p);
    return {
      level,
      points: envelope.anchorPoints(p.segments, a.scale),
      rooms: p.rooms.map((r, i) => {
        const x = a.rooms.find((z) => z.index === i);
        return { conditioned: r.conditioned, box: x ? { x1: x.box.x1 / a.scale, x2: x.box.x2 / a.scale, y1: x.box.y1 / a.scale, y2: x.box.y2 / a.scale } : null };
      }),
    };
  });
  return envelope.spaceAbove(input);
}

test('what is above each room, from the stacked plans', () => {
  const above = stacked();
  const at = (floor, name) => above[floor][plans[floor].rooms.findIndex((r) => r.name === name)];
  assert.equal(at(0, 'Guest Bedroom'), 'conditioned');
  assert.equal(at(0, 'Living Area'), 'roof_exposed'); // double height
  assert.equal(at(1, 'Daughter Bedroom 2'), 'roof_exposed'); // terrace above
  assert.equal(at(1, 'Master Bedroom'), 'unconditioned');
  assert.equal(at(2, 'Lounge'), 'roof_exposed'); // top floor
});

test('north arrow: direction from the symbol to its "N"', () => {
  const arrow = [
    { x1: 100, y1: 100, x2: 95, y2: 115, layer: 'sym' },
    { x1: 100, y1: 100, x2: 105, y2: 115, layer: 'sym' },
    { x1: 95, y1: 115, x2: 105, y2: 115, layer: 'sym' },
  ];
  assert.equal(envelope.detectNorth([{ str: 'N', x: 97, y: 85, w: 6, h: 8 }], arrow), 'up');
  assert.equal(envelope.detectNorth([{ str: 'N', x: 118, y: 105, w: 6, h: 8 }], arrow), 'right');
  assert.equal(envelope.detectNorth([{ str: 'BEDROOM', x: 97, y: 85, w: 30, h: 8 }], arrow), null);
  assert.equal(envelope.detectNorth(plans[0].items, plans[0].segments), null); // no arrow on these plans
});

test('drawings-only load of the reference bungalow is close to the consultant sheet', () => {
  // Plans matched to sheet rooms; heights from the sheet (14.5 ft).
  const MAP = {
    'Living Area': 'Living Area', Dining: 'Dining', 'Parents Bedroom': 'Parents Bed Room', Kitchen: 'Kitchen',
    'Guest Bedroom': 'Guest Bed room', 'Drawing Area': 'Drawing Room', 'Master Bedroom': 'Master Bed Room',
    'Daughter Bedroom 1': 'Daughter Bed Room-1', 'Daughter Bedroom 2': 'Daughter Bed Room -2',
    'Dressing+Toilet 3': 'Daughter Bed Room -2 Draess', Lounge: 'Lounge', 'Home Theatre': 'Home Theatre', Gym: 'Gym',
  };
  const above = stacked();
  const totals = {};
  ['up', 'down'].forEach((north) => {
    let ours = 0;
    let sheet = 0;
    plans.forEach((plan, f) => {
      const a = analyse(plan, north);
      plan.rooms.forEach((room, i) => {
        const ref = reference.rooms.find((r) => r.name === MAP[room.name] && r.floor.toLowerCase().startsWith(plan.floor));
        if (!ref) return;
        const x = a.rooms.find((z) => z.index === i);
        const res = engine.calculateRoom({
          ...room, height: ref.height, above: above[f][i] || 'conditioned', below: plan.floor === 'ground' ? 'ground' : 'conditioned',
          kitchenWatts: room.type === 'kitchen' ? 1000 : 0, ...envelope.toEngineEnvelope(x, ref.height, { north }),
        }, { city: 'ahmedabad' });
        ours += res.totals.tr;
        sheet += ref.expected.tr;
      });
    });
    totals[north] = { ours, sheet };
  });
  // The sheet's room orientations do not follow one north on these plans, so
  // check the spread over north settings rather than a single orientation.
  const { sheet } = totals.up;
  assert.ok(sheet > 50 && sheet < 55, `sheet ${sheet}`);
  assert.ok(Math.abs(totals.up.ours / sheet - 1) < 0.1, `north up ${totals.up.ours} vs ${sheet}`);
  assert.ok(Math.abs(totals.down.ours / sheet - 1) < 0.05, `north down ${totals.down.ours} vs ${sheet}`);
});
