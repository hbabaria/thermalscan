/*
 * ThermalScan envelope reader: works out each room's walls, which of them face
 * outside, and how much glass is on each, from the line work of a CAD floor
 * plan exported to PDF with its layers (wall, window, curtain wall).
 *
 * For each room found by src/drawing.js (label position and size), it casts
 * rays from the label to the surrounding walls to find the room's outline on
 * the page, checks that outline against the written size to get the drawing
 * scale, then looks along each side for window lines and for other rooms'
 * walls beyond it.
 *
 * Works in the browser (window.ThermalScan.envelope) and in Node via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ThermalScan = Object.assign(root.ThermalScan || {}, { envelope: api });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WALL_LAYER = /wall|^a-wal|partition|column|^col\b/i;
  const LOW_WALL_LAYER = /low\s*wall|parapet|railing/i;
  const GLASS_LAYER = /win|glaz|glass|^cw$|curtain|fenest/i;
  const DOOR_LAYER = /door/i;

  const SIDES = ['up', 'right', 'down', 'left'];
  const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

  /**
   * Splits segments into walls, glass and doors by layer name. Grid lines and
   * sheet borders that run across most of the plan are dropped.
   */
  function classifySegments(segments) {
    let walls = [];
    const glass = [];
    const doors = [];
    let layered = false;
    segments.forEach((s) => {
      const layer = s.layer || '';
      if (layer) layered = true;
      if (GLASS_LAYER.test(layer)) glass.push(s);
      else if (DOOR_LAYER.test(layer)) doors.push(s);
      else if (WALL_LAYER.test(layer) && !LOW_WALL_LAYER.test(layer)) walls.push(s);
    });
    if (walls.length) {
      const xs = walls.flatMap((s) => [s.x1, s.x2]);
      const ys = walls.flatMap((s) => [s.y1, s.y2]);
      const spanX = Math.max(...xs) - Math.min(...xs);
      const spanY = Math.max(...ys) - Math.min(...ys);
      walls = walls.filter((s) => Math.abs(s.x2 - s.x1) < 0.7 * spanX && Math.abs(s.y2 - s.y1) < 0.7 * spanY);
    }
    return { walls, glass, doors, layered: layered && walls.length > 0 };
  }

  const isHorizontal = (s, tol = 0.5) => Math.abs(s.y1 - s.y2) <= tol;
  const isVertical = (s, tol = 0.5) => Math.abs(s.x1 - s.x2) <= tol;

  /** Distance along a ray from (x, y) in direction side to the nearest segment crossing it. */
  function castRay(x, y, side, segments, maxDist) {
    let best = Infinity;
    for (const s of segments) {
      if (side === 'left' || side === 'right') {
        if (!isVertical(s)) continue;
        const sx = (s.x1 + s.x2) / 2;
        const lo = Math.min(s.y1, s.y2);
        const hi = Math.max(s.y1, s.y2);
        if (y < lo || y > hi) continue;
        const d = side === 'right' ? sx - x : x - sx;
        if (d > 0.5 && d < best) best = d;
      } else {
        if (!isHorizontal(s)) continue;
        const sy = (s.y1 + s.y2) / 2;
        const lo = Math.min(s.x1, s.x2);
        const hi = Math.max(s.x1, s.x2);
        if (x < lo || x > hi) continue;
        const d = side === 'down' ? sy - y : y - sy;
        if (d > 0.5 && d < best) best = d;
      }
    }
    return best <= maxDist ? best : Infinity;
  }

  function median(values) {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return Infinity;
    return v[Math.floor(v.length / 2)];
  }

  /**
   * Finds the room's outline around point (x, y). Rays are cast from a few
   * points around the label so that a door opening on one ray does not
   * decide the result.
   */
  function findBox(x, y, segments, maxDist) {
    const offsets = [-0.3, -0.15, 0, 0.15, 0.3];
    const firstPass = {};
    SIDES.forEach((side) => { firstPass[side] = castRay(x, y, side, segments, maxDist); });
    const w0 = Math.min(firstPass.left + firstPass.right, maxDist);
    const h0 = Math.min(firstPass.up + firstPass.down, maxDist);
    const result = {};
    ['left', 'right'].forEach((side) => {
      result[side] = median(offsets.map((o) => castRay(x, y + o * h0, side, segments, maxDist)));
    });
    ['up', 'down'].forEach((side) => {
      result[side] = median(offsets.map((o) => castRay(x + o * w0, y, side, segments, maxDist)));
    });
    if (!SIDES.every((s) => Number.isFinite(result[s]))) return null;
    return { x1: x - result.left, x2: x + result.right, y1: y - result.up, y2: y + result.down };
  }

  /** Total length of the union of intervals. */
  function unionLength(intervals) {
    const sorted = intervals.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
    let total = 0;
    let cur = null;
    sorted.forEach(([a, b]) => {
      if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b);
    });
    if (cur) total += cur[1] - cur[0];
    return total;
  }

  /** Glass length (page units) along one side of a box, within `band` of the side's line. */
  function glassOnSide(box, side, glass, band) {
    const intervals = [];
    glass.forEach((s) => {
      if (side === 'up' || side === 'down') {
        if (!isHorizontal(s, 1)) return;
        const line = side === 'up' ? box.y1 : box.y2;
        if (Math.abs((s.y1 + s.y2) / 2 - line) > band) return;
        const a = Math.max(Math.min(s.x1, s.x2), box.x1);
        const b = Math.min(Math.max(s.x1, s.x2), box.x2);
        intervals.push([a, b]);
      } else {
        if (!isVertical(s, 1)) return;
        const line = side === 'left' ? box.x1 : box.x2;
        if (Math.abs((s.x1 + s.x2) / 2 - line) > band) return;
        const a = Math.max(Math.min(s.y1, s.y2), box.y1);
        const b = Math.min(Math.max(s.y1, s.y2), box.y2);
        intervals.push([a, b]);
      }
    });
    return unionLength(intervals);
  }

  /** True when walls continue beyond this side (another room), sampled at three points along it. */
  function wallsBeyond(box, side, walls, start, reach) {
    const pts = [0.25, 0.5, 0.75];
    let hits = 0;
    pts.forEach((t) => {
      let x;
      let y;
      if (side === 'up' || side === 'down') {
        x = box.x1 + (box.x2 - box.x1) * t;
        y = side === 'up' ? box.y1 - start : box.y2 + start;
      } else {
        y = box.y1 + (box.y2 - box.y1) * t;
        x = side === 'left' ? box.x1 - start : box.x2 + start;
      }
      if (Number.isFinite(castRay(x, y, side, walls, reach))) hits++;
    });
    return hits >= 2;
  }

  /** Compass direction of a page side, given which way north points on the page. */
  function compassOf(side, north = 'up') {
    const pageAngle = { up: 0, right: 90, down: 180, left: 270 };
    const northAngle = typeof north === 'number' ? north
      : ({ up: 0, upright: 45, right: 90, downright: 135, down: 180, downleft: 225, left: 270, upleft: 315 })[north] ?? 0;
    const bearing = ((pageAngle[side] - northAngle) % 360 + 360) % 360;
    return COMPASS[Math.round(bearing / 45) % 8];
  }

  /**
   * @param {Array} rooms   rooms from drawing.extractRooms (need position, length, width)
   * @param {Array} segments  from pdfgeom
   * @param {object} options  north ('up' | 'right' | ... | degrees), glassHeight (ft, optional)
   * @returns {{ layered, scale, rooms: Array<{ index, box, scale, sides }> }}
   */
  function analyse(rooms, segments, options = {}) {
    const { walls, glass, doors, layered } = classifySegments(segments);
    // A room's outline is closed by walls, glass and door frames alike.
    const bounds = walls.concat(glass, doors.filter((d) => isHorizontal(d) || isVertical(d)));
    const out = { layered, scale: null, rooms: [] };
    if (!layered) return out;

    // First pass: outline and scale per room.
    const found = rooms.map((room, index) => {
      if (!room.position) return null;
      const box = findBox(room.position.x, room.position.y, bounds, 400);
      if (!box) return null;
      const bw = box.x2 - box.x1;
      const bh = box.y2 - box.y1;
      // Match the written size to the outline either way round.
      const a = { sx: bw / room.length, sy: bh / room.width };
      const b = { sx: bw / room.width, sy: bh / room.length };
      const spread = (p) => Math.abs(p.sx - p.sy) / Math.max(p.sx, p.sy);
      const pick = spread(a) <= spread(b) ? a : b;
      return { index, box, scale: (pick.sx + pick.sy) / 2, spread: spread(pick) };
    });

    // Drawing scale: median over rooms whose outline agrees with their written size.
    const good = found.filter((f) => f && f.spread < 0.15).map((f) => f.scale);
    const scale = median(good);
    if (!Number.isFinite(scale)) return out;
    out.scale = scale;

    const sideInfo = (box, bw, bh) => SIDES.map((side) => {
      const lengthFt = (side === 'up' || side === 'down') ? bw : bh;
      const glassFt = Math.min(lengthFt, glassOnSide(box, side, glass, 2.5 * scale) / scale);
      const beyond = wallsBeyond(box, side, walls, 2 * scale, 40 * scale);
      return {
        side,
        orientation: compassOf(side, options.north),
        lengthFt: +lengthFt.toFixed(2),
        glassFt: +glassFt.toFixed(2),
        external: glassFt >= 2 || !beyond,
      };
    });

    // How well a box's edges line up with wall and glass lines (fraction of perimeter).
    const edgeScore = (box) => {
      const all = walls.concat(glass);
      let covered = 0;
      SIDES.forEach((side) => { covered += glassOnSide(box, side, all, 1.5 * scale); });
      return covered / (2 * ((box.x2 - box.x1) + (box.y2 - box.y1)));
    };

    rooms.forEach((room, index) => {
      if (!room.position) return;
      const f = found[index];
      const fits = (p, q) => Math.abs(p - q) / q < 0.25;
      if (f) {
        const bw = (f.box.x2 - f.box.x1) / scale;
        const bh = (f.box.y2 - f.box.y1) / scale;
        if ((fits(bw, room.length) && fits(bh, room.width)) || (fits(bw, room.width) && fits(bh, room.length))) {
          out.rooms.push({ index, box: f.box, method: 'outline', sides: sideInfo(f.box, bw, bh) });
          return;
        }
      }
      // Open plan or broken outline: place the written size around the label,
      // whichever way round lines up better with the drawing.
      // The label need not sit in the middle of an open-plan area, so slide the
      // box (both ways round) around the label and keep the best fit.
      const { x, y } = room.position;
      let best = null;
      [[room.length, room.width], [room.width, room.length]].forEach(([w, h]) => {
        const stepX = Math.max(1, w / 12);
        const stepY = Math.max(1, h / 12);
        for (let dx = -w * 0.4; dx <= w * 0.4 + 1e-9; dx += stepX) {
          for (let dy = -h * 0.4; dy <= h * 0.4 + 1e-9; dy += stepY) {
            const cx = x + dx * scale;
            const cy = y + dy * scale;
            const box = { x1: cx - (w * scale) / 2, x2: cx + (w * scale) / 2, y1: cy - (h * scale) / 2, y2: cy + (h * scale) / 2 };
            // Prefer the centred box when fits are close.
            const score = edgeScore(box) - 0.02 * Math.hypot(dx / w, dy / h);
            if (!best || score > best.score) best = { box, w, h, score };
          }
        }
      });
      if (best.score < 0.2) return; // nothing lines up: leave it to the person
      out.rooms.push({ index, box: best.box, method: 'size', sides: sideInfo(best.box, best.w, best.h) });
    });
    return out;
  }


  /**
   * Corner points of walls and columns in feet, for lining one floor up with
   * another. Plans of different floors are often drawn at different zooms,
   * so everything is put in feet first.
   */
  function anchorPoints(segments, scale) {
    const seen = new Set();
    const out = [];
    segments.forEach((s) => {
      if (!/^(a-)?wall$|^wall\b|column|^col\b/i.test(s.layer || '') || LOW_WALL_LAYER.test(s.layer || '')) return;
      [[s.x1, s.y1], [s.x2, s.y2]].forEach(([x, y]) => {
        const p = { x: x / scale, y: y / scale };
        const k = `${Math.round(p.x * 2)},${Math.round(p.y * 2)}`;
        if (!seen.has(k)) { seen.add(k); out.push(p); }
      });
    });
    return out;
  }

  /**
   * Offset in feet that moves the upper plan onto the lower one: the shift
   * that lines up the most wall and column corners. Returns null when no
   * shift stands out.
   */
  function alignFloors(lowerPoints, upperPoints) {
    if (!lowerPoints.length || !upperPoints.length) return null;
    const votes = new Map();
    lowerPoints.forEach((a) => upperPoints.forEach((b) => {
      const k = `${Math.round(a.x - b.x)},${Math.round(a.y - b.y)}`;
      votes.set(k, (votes.get(k) || 0) + 1);
    }));
    const ranked = [...votes].sort((p, q) => q[1] - p[1]);
    const [key, count] = ranked[0];
    const [dx, dy] = key.split(',').map(Number);
    // Runner-up that is not just the next foot over.
    const rival = ranked.find(([k]) => {
      const [x, y] = k.split(',').map(Number);
      return Math.abs(x - dx) > 2 || Math.abs(y - dy) > 2;
    });
    const minCount = Math.max(15, 0.1 * Math.min(lowerPoints.length, upperPoints.length));
    if (count < minCount || (rival && rival[1] * 1.3 > count)) return null;
    return { dx, dy, votes: count };
  }

  /**
   * What is above each room of each floor, from the floor plans stacked
   * one on another. plans: [{ level (0 = ground), points, rooms: [{ box: {x1,y1,x2,y2} in ft, conditioned }] }]
   * Returns, per plan, an array (one per room) of 'conditioned' (mostly under
   * AC rooms), 'unconditioned' (under other rooms), 'roof_exposed' (nothing
   * above: top floor, terrace or double height) or null when the plans
   * could not be lined up.
   */
  function spaceAbove(plans) {
    const sorted = plans.map((p, i) => ({ p, i })).sort((a, b) => a.p.level - b.p.level);
    const out = plans.map((p) => p.rooms.map(() => null));
    const overlap = (a, b) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
    sorted.forEach(({ p, i }, k) => {
      const next = sorted[k + 1];
      if (!next) { out[i] = p.rooms.map(() => 'roof_exposed'); return; }
      if (next.p.level !== p.level + 1) return;
      const shift = alignFloors(p.points, next.p.points);
      if (!shift) return;
      const above = next.p.rooms.map((r) => ({
        conditioned: r.conditioned,
        box: { x1: r.box.x1 + shift.dx, x2: r.box.x2 + shift.dx, y1: r.box.y1 + shift.dy, y2: r.box.y2 + shift.dy },
      }));
      out[i] = p.rooms.map((r) => {
        if (!r.box) return null;
        const area = (r.box.x2 - r.box.x1) * (r.box.y2 - r.box.y1);
        const ac = above.filter((u) => u.conditioned).reduce((s, u) => s + overlap(r.box, u.box), 0) / area;
        const any = above.reduce((s, u) => s + overlap(r.box, u.box), 0) / area;
        if (ac >= 0.5) return 'conditioned';
        if (any >= 0.5) return 'unconditioned';
        return any < 0.2 ? 'roof_exposed' : 'unconditioned';
      });
    });
    return out;
  }


  /**
   * Looks for a north arrow: an "N" or "NORTH" label with a small symbol
   * beside it. North points from the symbol's centre towards the label.
   * Returns one of compassOf()'s north settings, or null.
   */
  function detectNorth(items, segments) {
    const labels = (items || []).filter((it) => /^\s*(n|north)\s*$/i.test(it.str));
    let best = null;
    labels.forEach((it) => {
      const lx = it.x + it.w / 2;
      const ly = it.y + it.h / 2;
      const reach = Math.max(it.h, 4) * 6;
      const near = segments.filter((sg) => {
        const mx = (sg.x1 + sg.x2) / 2;
        const my = (sg.y1 + sg.y2) / 2;
        return Math.hypot(mx - lx, my - ly) < reach && Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1) < reach * 1.5;
      });
      if (near.length < 2) return;
      let cx = 0;
      let cy = 0;
      near.forEach((sg) => { cx += sg.x1 + sg.x2; cy += sg.y1 + sg.y2; });
      cx /= 2 * near.length;
      cy /= 2 * near.length;
      const dx = lx - cx;
      const dy = ly - cy;
      if (Math.hypot(dx, dy) < it.h * 0.5) return;
      // Page y grows downward; angle measured clockwise from the top of the sheet.
      const angle = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
      const names = ['up', 'upright', 'right', 'downright', 'down', 'downleft', 'left', 'upleft'];
      const name = names[Math.round(angle / 45) % 8];
      if (!best || near.length > best.count) best = { north: name, count: near.length };
    });
    return best ? best.north : null;
  }

  /**
   * Engine walls and windows for one analysed room. Glass runs of 6 ft or more
   * (French windows, glazed walls) are taken as 9.5 ft high, or the room
   * height less 1 ft if lower, as on the consultant sheet; shorter runs
   * (windows, ventilators) as 4 ft, unless glassHeight is given.
   */
  function toEngineEnvelope(analysedRoom, roomHeight, options = {}) {
    const walls = [];
    const windows = [];
    analysedRoom.sides.forEach((s) => {
      const orientation = options.north !== undefined ? compassOf(s.side, options.north) : s.orientation;
      if (s.external) {
        walls.push({ orientation, length: s.lengthFt, type: 'exterior' });
        if (s.glassFt >= 2) {
          const h = options.glassHeight || (s.glassFt >= 6 ? Math.max(4, Math.min(9.5, roomHeight - 1)) : 4);
          windows.push({ orientation, area: +(s.glassFt * Math.min(h, roomHeight)).toFixed(1) });
        }
      } else {
        walls.push({ length: s.lengthFt, type: options.internalWalls || 'partition_unconditioned' });
      }
    });
    return { walls, windows };
  }

  return { classifySegments, findBox, analyse, compassOf, toEngineEnvelope, anchorPoints, alignFloors, spaceAbove, detectNorth, SIDES };
});
