/*
 * ThermalScan pipeline: drawing pages in, engine project out.
 *
 * The one place that turns what was read from a drawing into review rows, and
 * review rows into an engine project. The page (index.html), the command line
 * tool (bin/thermalscan.js) and the tests all call these functions, so a change
 * here shows up the same way in each.
 *
 *   fromPages(pages, fileName)       pages read by src/reader.js (browser) or bin/plans.js (Node)
 *                                     -> { rooms: [row], plans, ocr, geometry, north, missingSizes, warnings }
 *   stackFloors(plans, rows)         sets row.aboveAuto from the floor plans lined up on one another
 *   buildProject(rows, options)      ticked rows -> engine.calculateProject() result
 *
 * Works in the browser (window.ThermalScan.pipeline) and in Node via require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'), require('./drawing.js'), require('./envelope.js'));
  } else {
    const ts = root.ThermalScan || {};
    root.ThermalScan = Object.assign(ts, { pipeline: factory(ts.engine, ts.drawing, ts.envelope) });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (engine, drawing, envelope) {
  'use strict';

  const FLOOR_NAMES = {
    basement: 'Basement', ground: 'Ground Floor', first: 'First Floor', second: 'Second Floor',
    third: 'Third Floor', fourth: 'Fourth Floor', terrace: 'Terrace / Penthouse',
  };
  const FLOOR_ORDER = Object.keys(FLOOR_NAMES);

  /** Room height given to rows read from a drawing, ft, until the person sets it. */
  const DEFAULT_HEIGHT = 12;

  /**
   * Review rows and floor plans from one drawing file.
   * @param {Array} pages  [{ passes: [items], ocr, segments, warnings? }], one entry per page;
   *   passes are positioned text items (one list, or several OCR passes to merge);
   *   warnings are problems met while reading the page, shown to the person
   * @param {string} fileName  used to tell the floor ("Ground Floor.pdf")
   * Rows found on the drawing's wall and window layers carry
   * `envelope: { method, sides: [{ side, lengthFt, glassFt, external }] }`
   * with sides as drawn on the page (up, right, down, left), and start with
   * facing 'drawing'.
   */
  function fromPages(pages, fileName) {
    const rooms = [];
    const plans = [];
    const missingSizes = [];
    const warnings = [];
    let ocr = false;
    let geometry = false;
    let north = null;
    pages.forEach((p) => {
      const results = p.passes.map((items) => drawing.extractRooms(items, { ocr: p.ocr }));
      const found = results.length > 1 ? drawing.mergeRoomLists(results.map((r) => r.rooms), 15) : results[0].rooms;
      const floor = drawing.detectFloorFromName(fileName) || results.map((r) => r.floor).find(Boolean) || 'ground';
      ocr = ocr || p.ocr;
      warnings.push(...(p.warnings || []));
      const foundNames = found.map((r) => r.name.toLowerCase());
      results[0].unmatchedLabels.forEach((l) => {
        if (drawing.classify(l)?.conditioned && !foundNames.some((n) => n.includes(l.toLowerCase()))) missingSizes.push(l);
      });

      if (!north && p.segments.length) north = envelope.detectNorth(p.passes[0], p.segments);
      const analysis = p.segments.length ? envelope.analyse(found, p.segments) : { rooms: [] };
      const plan = { floor, points: [], rooms: [] };
      if (analysis.scale) {
        geometry = true;
        plan.points = envelope.anchorPoints(p.segments, analysis.scale);
      }
      found.forEach((r, index) => {
        const a = analysis.rooms.find((x) => x.index === index);
        const row = {
          include: r.conditioned,
          name: r.name,
          type: r.type,
          floor,
          length: r.length,
          width: r.width,
          height: DEFAULT_HEIGHT,
          occupants: r.occupants,
          equipmentWatts: r.equipmentWatts,
          facing: a ? 'drawing' : 'west',
          windowToWallRatio: r.windowToWallRatio,
          above: 'auto',
          sizeText: r.sizeText,
        };
        if (a) {
          row.envelope = { method: a.method, sides: a.sides.map(({ side, lengthFt, glassFt, external }) => ({ side, lengthFt, glassFt, external })) };
          plan.rooms.push({
            row,
            conditioned: r.conditioned,
            box: { x1: a.box.x1 / analysis.scale, x2: a.box.x2 / analysis.scale, y1: a.box.y1 / analysis.scale, y2: a.box.y2 / analysis.scale },
          });
        }
        rooms.push(row);
      });
      plans.push(plan);
    });
    return { rooms, plans, ocr, geometry, north, missingSizes, warnings };
  }

  /**
   * What is above each room, from the floor plans lined up on one another.
   * Clears row.aboveAuto on every row, then sets it where the plans say.
   * @param {Array} plans  plans from fromPages() of every file
   * @param {Array} rows   all review rows
   */
  function stackFloors(plans, rows) {
    rows.forEach((r) => { delete r.aboveAuto; });
    const input = plans
      .filter((p) => p.points.length)
      .map((p) => ({ level: FLOOR_ORDER.indexOf(p.floor), points: p.points, rooms: p.rooms }));
    if (!input.length) return;
    const result = envelope.spaceAbove(input);
    input.forEach((p, i) => p.rooms.forEach((pr, j) => {
      if (result[i][j]) pr.row.aboveAuto = result[i][j];
    }));
  }

  /** Engine walls and windows for a row read from the drawing geometry. */
  function drawingEnvelope(row, north) {
    return envelope.toEngineEnvelope(row.envelope, row.height, { north });
  }

  /** The highest floor among the rows, as a FLOOR_ORDER key. */
  function topFloorOf(rows) {
    return rows.map((r) => r.floor).sort((a, b) => FLOOR_ORDER.indexOf(a) - FLOOR_ORDER.indexOf(b)).pop();
  }

  /**
   * One review row as an engine room.
   * @param {object} options  topFloor, wallConstruction, north
   */
  function toEngineRoom(r, options) {
    const room = {
      name: r.name,
      floor: FLOOR_NAMES[r.floor] || r.floor,
      length: r.length,
      width: r.width,
      height: r.height,
      occupants: r.occupants,
      equipmentWatts: r.equipmentWatts,
      kitchenWatts: r.type === 'kitchen' ? 1000 : 0,
      wallConstruction: options.wallConstruction,
      facing: r.facing === 'internal' ? 'west' : r.facing,
      windowToWallRatio: r.windowToWallRatio,
      above: r.above === 'auto' ? (r.aboveAuto || (r.floor === options.topFloor ? 'roof_exposed' : 'conditioned')) : r.above,
      below: r.floor === 'ground' || r.floor === 'basement' ? 'ground' : 'conditioned',
    };
    if (r.facing === 'drawing' && r.envelope) {
      Object.assign(room, drawingEnvelope(r, options.north));
    } else if (r.facing === 'internal') {
      const L = Math.max(r.length, r.width);
      const W = Math.min(r.length, r.width);
      room.walls = [L, W, L, W].map((length) => ({ length, type: 'partition_unconditioned' }));
      room.windows = [];
    }
    return room;
  }

  /**
   * The engine project for the ticked rows.
   * @param {Array} rows  review rows; rows with include false are left out
   * @param {object} options  name, city, glassShading, wallConstruction, north
   */
  function buildProject(rows, options = {}) {
    const selected = rows.filter((r) => r.include);
    if (!selected.length) throw new Error('Tick at least one room to air-condition.');
    const roomOptions = {
      topFloor: topFloorOf(selected),
      wallConstruction: options.wallConstruction || 'exposed_brick',
      north: options.north || 'up',
    };
    return engine.calculateProject({
      name: options.name || 'Cooling load calculation',
      city: options.city || 'ahmedabad',
      settings: { glassShading: options.glassShading || 'clear_with_blinds' },
      rooms: selected.map((r) => toEngineRoom(r, roomOptions)),
    });
  }

  return { FLOOR_NAMES, FLOOR_ORDER, DEFAULT_HEIGHT, fromPages, stackFloors, drawingEnvelope, topFloorOf, toEngineRoom, buildProject };
});
