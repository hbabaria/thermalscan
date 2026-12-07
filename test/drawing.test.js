'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const drawing = require('../src/drawing.js');

const close = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg || ''} expected ${expected}, got ${actual}`);

test('parses feet-inch sizes in the forms CAD exports use', () => {
  const cases = [
    [`23'-9" X 20'-3"`, 23.75, 20.25],
    [`18'-0" X 26'9"`, 26.75, 18],
    [`23'-9"X20'-3"`, 23.75, 20.25],
    [`5'­0" X 5'­0"`, 5, 5], // soft hyphen from some PDF exports
    [`12′-6″ x 10′`, 12.5, 10],
    [`12' x 14'`, 14, 12],
  ];
  for (const [raw, length, width] of cases) {
    const s = drawing.parseSize(raw);
    assert.ok(s, raw);
    close(s.length, length, 1e-9, raw);
    close(s.width, width, 1e-9, raw);
    assert.equal(s.unit, 'ft-in');
  }
});

test('parses metric and plain sizes', () => {
  close(drawing.parseSize("4200 X 3600").length, 4200 / 304.8, 0.01);
  assert.equal(drawing.parseSize('4200 X 3600').unit, 'mm');
  close(drawing.parseSize("4.2 x 3.6 M").length, 4.2 * 3.2808, 0.01);
  close(drawing.parseSize("4.2 x 3.6").width, 3.6 * 3.2808, 0.01);
  assert.equal(drawing.parseSize('14 x 12').unit, 'ft');
});

test('rejects text that is not a room size', () => {
  assert.equal(drawing.parseSize('2.0 X1.5 X 1.20'), null); // equipment size in metres, too small for a room
  assert.equal(drawing.parseSize('DW11'), null);
  assert.equal(drawing.parseSize('1:100'), null);
});

test('label classification', () => {
  assert.equal(drawing.classify('MASTER BEDROOM').type, 'master_bedroom');
  assert.equal(drawing.classify('DINING DECK').type, 'outdoor');
  assert.equal(drawing.classify('POWDER TOILET').conditioned, false);
  assert.equal(drawing.classify('DRESSING+TOILET').conditioned, true);
  assert.equal(drawing.looksLikeLabel('casting as per the positions in drawing.'), false);
  assert.equal(drawing.looksLikeLabel("6'3\" WIDE PASSAGE"), false);
  assert.equal(drawing.looksLikeLabel('LIVING AREA'), true);
});

test('floor from file name', () => {
  assert.equal(drawing.detectFloorFromName('HVAC Ground Floor Layout.pdf'), 'ground');
  assert.equal(drawing.detectFloorFromName('GF_plan.pdf'), 'ground');
  assert.equal(drawing.detectFloorFromName('first-floor.pdf'), 'first');
  assert.equal(drawing.detectFloorFromName('Second  Floor  Layout.pdf'), 'second');
  assert.equal(drawing.detectFloorFromName('plan.pdf'), null);
});

// Text items from three real CAD floor plans of an Ahmedabad bungalow
// (title block removed). Areas checked against the consultant's heat load sheet.
const PLANS = {
  ground: {
    expect: { 'Living Area': 678, Dining: 499.7, 'Parents Bedroom': 504, Kitchen: 501.2, 'Guest Bedroom': 346.5, 'Drawing Area': 360 },
    notConditioned: ['Powder Toilet', 'Parking', 'Verandah', 'Dining Deck'],
  },
  first: {
    expect: { 'Master Bedroom': 656.6, 'Daughter Bedroom 1': 480.9, 'Daughter Bedroom 2': 536.5, 'Dressing+Toilet': 352.8, 'Dressing+Toilet 3': 350.6 },
    notConditioned: ['Balcony'],
  },
  second: {
    expect: { 'Home Theatre': 480.9, Lounge: 668.3, Gym: 284.6 },
    notConditioned: ['Attach Toilet'],
  },
};

for (const [floor, spec] of Object.entries(PLANS)) {
  test(`reads the ${floor} floor plan`, () => {
    const items = require(`./fixtures/plan-${floor}-floor.items.json`);
    const result = drawing.extractRooms(items);
    const byName = Object.fromEntries(result.rooms.map((r) => [r.name, r]));
    for (const [name, area] of Object.entries(spec.expect)) {
      assert.ok(byName[name], `${name} not found; got ${Object.keys(byName).join(', ')}`);
      close(byName[name].area, area, 0.1, name);
      assert.equal(byName[name].conditioned, true, `${name} should be conditioned`);
    }
    for (const name of spec.notConditioned) {
      const room = byName[name];
      if (room) assert.equal(room.conditioned, false, `${name} should not be conditioned`);
    }
    // General notes on the sheet must not become rooms.
    assert.ok(!result.rooms.some((r) => /casting|positions/i.test(r.name)));
  });
}

test('room defaults scale with type and area', () => {
  const living = drawing.defaultsFor('living', 672);
  assert.equal(living.occupants, 11);
  assert.equal(drawing.defaultsFor('bedroom', 500).occupants, 2);
  assert.equal(drawing.defaultsFor('theatre', 100).occupants, 6);
});

test('scanned pages are sent to OCR', () => {
  assert.equal(drawing.needsOcr([]), true);
  assert.equal(drawing.needsOcr(require('./fixtures/plan-first-floor.items.json')), false);
});

test('OCR words become positioned items', () => {
  const items = drawing.fromOcrWords([
    { text: 'BEDROOM', confidence: 90, bbox: { x0: 100, y0: 200, x1: 180, y1: 215 } },
    { text: `12'-0"`, confidence: 85, bbox: { x0: 95, y0: 222, x1: 140, y1: 236 } },
    { text: 'X', confidence: 85, bbox: { x0: 145, y0: 222, x1: 152, y1: 236 } },
    { text: `14'-6"`, confidence: 85, bbox: { x0: 157, y0: 222, x1: 200, y1: 236 } },
    { text: '~~', confidence: 10, bbox: { x0: 0, y0: 0, x1: 5, y1: 5 } },
  ]);
  assert.equal(items.length, 4);
  const result = drawing.extractRooms(items);
  assert.equal(result.rooms.length, 1);
  assert.equal(result.rooms[0].name, 'Bedroom');
  close(result.rooms[0].area, 14.5 * 12, 1e-9);
});

test('repairs sizes that OCR misreads', () => {
  const cases = [
    [`20-3" 15-0"`, 20.25, 15],
    [`29'-0"X 18-6"`, 29, 18.5],
    [`23'9' X 20'3'`, 23.75, 20.25],
    [`23'19" x 20'-3"`, 23.75, 20.25],
  ];
  for (const [raw, length, width] of cases) {
    const s = drawing.parseSize(drawing.repairOcrSize(raw));
    assert.ok(s, raw);
    close(s.length, length, 1e-9, raw);
    close(s.width, width, 1e-9, raw);
  }
  assert.equal(drawing.parseSize(`23'19" x 20'-3"`), null, 'inches of 12 or more are not a size');
});

test('OCR misreads in room labels are put right', () => {
  assert.equal(drawing.repairOcrLabel('MASTER BEDR0OM'), 'MASTER BEDROOM');
  assert.equal(drawing.repairOcrLabel('Dressing+Toi1et'), 'DRESSING+TOILET');
  assert.equal(drawing.repairOcrLabel('Dre Sing +Toilet'), 'DRESSING +TOILET');
  assert.equal(drawing.repairOcrLabel('Gyrn'), 'GYM');
  // Sizes, door tags and unknown words are left alone.
  assert.equal(drawing.repairOcrLabel("14'-6\" X 12'-0\""), "14'-6\" X 12'-0\"");
  assert.equal(drawing.repairOcrLabel('D3'), 'D3');
  assert.equal(drawing.repairOcrLabel('Dn'), 'Dn');
});

test('rooms from two OCR passes are joined without repeats', () => {
  const a = [{ name: 'Bedroom', length: 14, width: 12, position: { x: 100, y: 100 } }];
  const b = [
    { name: 'Bedroom', length: 14, width: 12, position: { x: 104, y: 98 } },
    { name: 'Kitchen', length: 10, width: 8, position: { x: 300, y: 100 } },
    { name: 'Bedrm', length: 14, width: 12, position: { x: 500, y: 500 } },
  ];
  assert.deepEqual(drawing.mergeRoomLists([a, b], 15).map((r) => r.name), ['Bedroom', 'Kitchen']);
});
