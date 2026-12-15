/*
 * ThermalScan cooling load engine.
 *
 * One calculation used by every page and by the tests. It follows the layout of
 * the Carrier E-20 / ISHRAE room heat load sheet that Indian MEP consultants use:
 * solar gain through glass, transmission through walls and roof with an
 * equivalent temperature difference (ETD), transmission through glass,
 * partitions, ceiling and floor, internal loads, infiltration, and outside air
 * split by the coil bypass factor into an effective room load and an outside
 * air load.
 *
 * Units are imperial throughout (ft, ft², °F, gr/lb, BTU/hr, CFM, TR).
 *
 * Works in the browser as a classic <script> (exposes window.ThermalScan.engine)
 * and in Node via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ThermalScan = Object.assign(root.ThermalScan || {}, { engine: api });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Reference data
  // ---------------------------------------------------------------------------

  /** Summer design conditions. moistureDiff = outdoor minus indoor humidity ratio, gr/lb. */
  const CLIMATE = {
    // Hot & dry
    ahmedabad: { name: 'Ahmedabad', outsideDBT: 113, moistureDiff: 18.36, category: 'hot_dry' },
    delhi: { name: 'Delhi', outsideDBT: 113, moistureDiff: 20, category: 'hot_dry' },
    jaipur: { name: 'Jaipur', outsideDBT: 111, moistureDiff: 19, category: 'hot_dry' },
    rajkot: { name: 'Rajkot', outsideDBT: 113, moistureDiff: 18.36, category: 'hot_dry' },
    jodhpur: { name: 'Jodhpur', outsideDBT: 113, moistureDiff: 21, category: 'hot_dry' },
    nagpur: { name: 'Nagpur', outsideDBT: 113, moistureDiff: 22, category: 'hot_dry' },
    // Warm & humid
    mumbai: { name: 'Mumbai', outsideDBT: 95, moistureDiff: 45, category: 'warm_humid' },
    chennai: { name: 'Chennai', outsideDBT: 100, moistureDiff: 42, category: 'warm_humid' },
    kolkata: { name: 'Kolkata', outsideDBT: 100, moistureDiff: 48, category: 'warm_humid' },
    kochi: { name: 'Kochi', outsideDBT: 91, moistureDiff: 50, category: 'warm_humid' },
    goa: { name: 'Goa', outsideDBT: 93, moistureDiff: 48, category: 'warm_humid' },
    visakhapatnam: { name: 'Visakhapatnam', outsideDBT: 97, moistureDiff: 44, category: 'warm_humid' },
    // Composite
    bangalore: { name: 'Bangalore', outsideDBT: 97, moistureDiff: 25, category: 'composite' },
    pune: { name: 'Pune', outsideDBT: 102, moistureDiff: 28, category: 'composite' },
    hyderabad: { name: 'Hyderabad', outsideDBT: 108, moistureDiff: 30, category: 'composite' },
    lucknow: { name: 'Lucknow', outsideDBT: 111, moistureDiff: 32, category: 'composite' },
    indore: { name: 'Indore', outsideDBT: 107, moistureDiff: 28, category: 'composite' },
    bhopal: { name: 'Bhopal', outsideDBT: 108, moistureDiff: 29, category: 'composite' },
    // Moderate
    chandigarh: { name: 'Chandigarh', outsideDBT: 104, moistureDiff: 26, category: 'moderate' },
    coimbatore: { name: 'Coimbatore', outsideDBT: 99, moistureDiff: 30, category: 'moderate' },
    mysore: { name: 'Mysore', outsideDBT: 97, moistureDiff: 28, category: 'moderate' },
    // Cold
    shimla: { name: 'Shimla', outsideDBT: 77, moistureDiff: 8, category: 'cold' },
    srinagar: { name: 'Srinagar', outsideDBT: 86, moistureDiff: 12, category: 'cold' },
    darjeeling: { name: 'Darjeeling', outsideDBT: 68, moistureDiff: 5, category: 'cold' },
    // Coastal humid
    surat: { name: 'Surat', outsideDBT: 104, moistureDiff: 38, category: 'coastal_humid' },
    jamnagar: { name: 'Jamnagar', outsideDBT: 104, moistureDiff: 36, category: 'coastal_humid' },
    mangalore: { name: 'Mangalore', outsideDBT: 91, moistureDiff: 52, category: 'coastal_humid' },
  };

  const ORIENTATIONS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

  /**
   * Peak solar gain through glass, BTU/hr·ft², before shading. These are the
   * consultant sheet's values for the late-afternoon design hour (about 4 PM,
   * May, ~23°N), which is why east and south faces only see diffuse light.
   */
  const SOLAR_GAIN_FACTOR = {
    north: 23, northeast: 12, east: 12, southeast: 12,
    south: 12, southwest: 85, west: 163, northwest: 138, horizontal: 118,
  };

  /**
   * Equivalent temperature difference, °F, for the same design hour, as given
   * on the consultant sheet for Ahmedabad (113 − 75 = 38 °F). For other cities
   * the ETD is shifted by the change in that temperature difference.
   */
  const ETD = {
    north: 21, northeast: 27, east: 35, southeast: 35,
    south: 33, southwest: 31, west: 29, northwest: 23, roof: 52,
  };
  const ETD_REFERENCE_DT = 113 - 75;

  /** Overall heat transfer coefficients, BTU/hr·ft²·°F. */
  const U = {
    wall: { exposed_brick: 0.41, insulated: 0.088, concrete: 0.55, lightweight: 0.35 },
    roof: { roof_exposed: 0.4, roof_insulated: 0.088 },
    glass: 0.86,
    partition: 0.41,
    slab: 0.4,
  };

  /** Shading coefficient applied to the solar gain factor. */
  const GLASS_SHADING = {
    clear_with_blinds: 0.25,
    clear_bare: 0.52,
    low_e: 0.35,
  };

  /** Adjacent unconditioned spaces are taken as (outside − inside − 5) °F. */
  const UNCONDITIONED_OFFSET = 5;

  const SENSIBLE_AIR = 1.08; // BTU/hr per CFM·°F
  const LATENT_AIR = 0.68; // BTU/hr per CFM·gr/lb
  const BTU_PER_WATT = 3.413;
  const BTU_PER_TR = 12000;

  const DEFAULT_SETTINGS = {
    insideDBT: 75,
    insideRH: 55,
    bypassFactor: 0.1,
    adp: 52, // apparatus dew point, °F
    safetyFactor: 0.05, // on room sensible, room latent and outside air heat
    // Set these to use a different factor on one part only, as some sheets do.
    sensibleSafetyFactor: null,
    latentSafetyFactor: null,
    outsideAirSafetyFactor: null,
    infiltrationACH: 0.2,
    freshAirCfmPerPerson: 7.5,
    freshAirCfmPerSqft: 0.06, // ASHRAE 62.1 area component, as on the consultant sheet
    peopleSensible: 285,
    peopleLatent: 165,
    lightingWattsPerSqft: 1.0,
    lightingFactor: 1.25, // ballast/allowance factor used on the consultant sheet
    kitchenSensibleShare: 0.95, // cooking equipment: 95% sensible, 5% latent
    glassShading: 'clear_with_blinds',
  };

  const STANDARD_TR = [0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 5.5, 6, 7.5, 8.5, 10, 11, 12.5, 15, 16, 20, 25, 30];

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function num(value, label) {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error(`${label} must be a number (got ${value})`);
    return n;
  }

  function positive(value, label) {
    const n = num(value, label);
    if (n <= 0) throw new Error(`${label} must be greater than zero (got ${value})`);
    return n;
  }

  function nonNegative(value, label) {
    const n = num(value, label);
    if (n < 0) throw new Error(`${label} cannot be negative (got ${value})`);
    return n;
  }

  function orientationOf(value, label) {
    const o = String(value || '').toLowerCase().replace(/[\s_-]/g, '');
    const map = { n: 'north', ne: 'northeast', e: 'east', se: 'southeast', s: 'south', sw: 'southwest', w: 'west', nw: 'northwest' };
    const resolved = map[o] || o;
    if (!ORIENTATIONS.includes(resolved)) throw new Error(`${label}: unknown orientation "${value}"`);
    return resolved;
  }

  function pick(table, key, label) {
    if (!(key in table)) throw new Error(`${label}: unknown value "${key}" (expected one of ${Object.keys(table).join(', ')})`);
    return table[key];
  }

  function recommendTR(tr) {
    return STANDARD_TR.find((size) => size >= tr) || Math.ceil(tr / 5) * 5;
  }

  /** Design conditions for a city, with the project's inside conditions applied. */
  function designConditions(city, settings) {
    const key = String(city || 'ahmedabad').toLowerCase();
    const climate = pick(CLIMATE, key, 'City');
    const s = Object.assign({}, DEFAULT_SETTINGS, settings);
    const rawDT = climate.outsideDBT - s.insideDBT;
    const warnings = [];
    if (rawDT <= 0) {
      warnings.push(`${climate.name}: summer design temperature (${climate.outsideDBT} °F) is not above the inside design (${s.insideDBT} °F); conduction and outside air sensible loads are taken as zero.`);
    }
    return {
      city: key,
      cityName: climate.name,
      category: climate.category,
      outsideDBT: climate.outsideDBT,
      insideDBT: s.insideDBT,
      insideRH: s.insideRH,
      deltaT: Math.max(0, rawDT),
      moistureDiff: climate.moistureDiff,
      etdShift: rawDT - ETD_REFERENCE_DT,
      warnings,
    };
  }

  function etd(face, conditions) {
    return Math.max(0, ETD[face] + conditions.etdShift);
  }

  // ---------------------------------------------------------------------------
  // Envelope helpers
  // ---------------------------------------------------------------------------

  /**
   * Builds a conservative envelope when the drawing does not say which walls
   * are external: a corner room with the long wall facing `facing` (default
   * west, the worst afternoon face) and the short wall facing 90° to its left
   * (west → south), glazing at `windowToWallRatio` of the external walls, and the
   * other two walls against unconditioned space (passages, toilets), as Indian
   * consultants assume. The result is flagged as
   * assumed so the report can ask for it to be checked.
   */
  function assumeEnvelope({ length, width, height, facing = 'west', windowToWallRatio = 0.2, internalWalls = 'partition_unconditioned' }) {
    const L = positive(length, 'Length');
    const W = positive(width, 'Width');
    const H = positive(height, 'Height');
    const long = orientationOf(facing, 'Facing');
    const next = ORIENTATIONS[(ORIENTATIONS.indexOf(long) + 6) % 8]; // 90° anticlockwise
    const ratio = nonNegative(windowToWallRatio, 'Window to wall ratio');
    return {
      assumed: true,
      walls: [
        { orientation: long, length: Math.max(L, W), type: 'exterior' },
        { orientation: next, length: Math.min(L, W), type: 'exterior' },
        { length: Math.max(L, W), type: internalWalls },
        { length: Math.min(L, W), type: internalWalls },
      ],
      windows: [
        { orientation: long, area: +(Math.max(L, W) * H * ratio).toFixed(1) },
        { orientation: next, area: +(Math.min(L, W) * H * ratio).toFixed(1) },
      ],
    };
  }

  // ---------------------------------------------------------------------------
  // Room calculation
  // ---------------------------------------------------------------------------

  /**
   * @param {object} room
   *   name, floor, length, width, height (ft), occupants (area overrides length × width)
   *   Envelope, either described:
   *     walls: [{ orientation, length, type: 'exterior' | 'partition_unconditioned' | 'partition_conditioned', construction }]
   *     windows: [{ orientation, area, shading }]
   *     above: 'roof_exposed' | 'roof_insulated' | 'conditioned' | 'unconditioned'
   *     below: 'conditioned' | 'unconditioned' | 'ground'
   *   or given as E-20 sheet entries (areas already measured, as a consultant enters them):
   *     components: {
   *       glass: [{ orientation | 'horizontal', area, shading }],
   *       walls: [{ orientation, area, u }],
   *       roof: [{ area, u, label }],
   *       partitions: [{ area, td, u }], ceiling: [{ area, td, u }], floor: [{ area, td, u }],
   *       glassArea, infiltrationCfm, outsideAirCfm
   *     }
   *   wallConstruction, equipmentWatts, kitchenWatts, lightingWattsPerSqft
   *   settings: per-room overrides of the project settings (e.g. safetyFactor)
   * @param {object} project  city, settings
   */
  function calculateRoom(room, project = {}) {
    const s = Object.assign({}, DEFAULT_SETTINGS, project.settings, room.settings);
    const cond = designConditions(project.city, s);
    const warnings = cond.warnings.slice();

    const name = room.name || 'Room';
    const L = positive(room.length, `${name} length`);
    const W = positive(room.width, `${name} width`);
    const H = positive(room.height, `${name} height`);
    const area = room.area != null ? positive(room.area, `${name} area`) : L * W;
    const volume = area * H;
    const occupants = nonNegative(room.occupants ?? 0, `${name} occupants`);
    const defaultWall = room.wallConstruction || 'exposed_brick';

    const dt = cond.deltaT;
    const dtAdjacent = Math.max(0, dt - UNCONDITIONED_OFFSET);
    const lines = { solar: [], walls: [], glass: [], partitions: [], roof: [], ceiling: [], floor: [] };
    let assumedEnvelope = false;

    if (room.components) {
      const c = room.components;
      let glassTotal = 0;
      (c.glass || []).forEach((g, i) => {
        const label = `${name} glass ${i + 1}`;
        const face = g.orientation === 'horizontal' ? 'horizontal' : orientationOf(g.orientation, label);
        const a = nonNegative(g.area, `${label} area`);
        if (!a) return;
        const shading = typeof g.shading === 'number' ? g.shading : pick(GLASS_SHADING, g.shading || s.glassShading, `${label} shading`);
        const factor = SOLAR_GAIN_FACTOR[face];
        lines.solar.push({ label: face === 'horizontal' ? 'Skylight' : `Glass – ${face}`, area: a, factor, shading, btuh: a * factor * shading });
        glassTotal += a;
      });
      const glassArea = c.glassArea != null ? nonNegative(c.glassArea, `${name} glass area`) : glassTotal;
      if (glassArea) lines.glass.push({ label: 'All glass', area: glassArea, u: U.glass, td: dt, btuh: glassArea * U.glass * dt });
      (c.walls || []).forEach((w, i) => {
        const label = `${name} wall ${i + 1}`;
        const face = orientationOf(w.orientation, label);
        const a = nonNegative(w.area, `${label} area`);
        if (!a) return;
        const u = w.u != null ? num(w.u, `${label} U`) : pick(U.wall, w.construction || defaultWall, `${label} construction`);
        const td = etd(face, cond);
        lines.walls.push({ label: `Wall – ${face}`, area: a, u, td, btuh: a * u * td });
      });
      (c.roof || []).forEach((r, i) => {
        const a = nonNegative(r.area, `${name} roof ${i + 1} area`);
        if (!a) return;
        const u = r.u != null ? num(r.u, `${name} roof ${i + 1} U`) : U.roof.roof_exposed;
        const td = etd('roof', cond);
        lines.roof.push({ label: r.label || 'Roof', area: a, u, td, btuh: a * u * td });
      });
      const adjacent = (list, key, label, defaultU) => (list || []).forEach((x, i) => {
        const a = nonNegative(x.area, `${name} ${key} ${i + 1} area`);
        if (!a) return;
        const td = x.td != null ? Math.max(0, num(x.td, `${name} ${key} ${i + 1} ΔT`)) : dtAdjacent;
        const u = x.u != null ? num(x.u, `${name} ${key} ${i + 1} U`) : defaultU;
        lines[key].push({ label: x.label || label, area: a, u, td, btuh: a * u * td });
      });
      adjacent(c.partitions, 'partitions', 'Partition', U.partition);
      adjacent(c.ceiling, 'ceiling', 'Ceiling', U.slab);
      adjacent(c.floor, 'floor', 'Floor', U.slab);
    } else {
      let envelope = { walls: room.walls, windows: room.windows || [] };
      if (!Array.isArray(room.walls) || room.walls.length === 0) {
        envelope = assumeEnvelope({ length: L, width: W, height: H, facing: room.facing, windowToWallRatio: room.windowToWallRatio, internalWalls: room.internalWalls });
        if (Array.isArray(room.windows) && room.windows.length) envelope.windows = room.windows;
        assumedEnvelope = true;
        warnings.push(`${name}: external walls and glazing not given; assumed a corner room with the long wall facing ${envelope.walls[0].orientation}. Check against the drawing.`);
      }

      // Glass area per orientation, to subtract from the matching external wall.
      const glassByFace = {};
      envelope.windows.forEach((win, i) => {
        const face = orientationOf(win.orientation, `${name} window ${i + 1}`);
        const glassArea = nonNegative(win.area, `${name} window ${i + 1} area`);
        if (glassArea === 0) return;
        glassByFace[face] = (glassByFace[face] || 0) + glassArea;
        const shading = typeof win.shading === 'number' ? win.shading : pick(GLASS_SHADING, win.shading || s.glassShading, `${name} window ${i + 1} shading`);
        const factor = SOLAR_GAIN_FACTOR[face];
        lines.solar.push({ label: `Glass – ${face}`, area: glassArea, factor, shading, btuh: glassArea * factor * shading });
        lines.glass.push({ label: `Glass – ${face}`, area: glassArea, u: U.glass, td: dt, btuh: glassArea * U.glass * dt });
      });

      const wallByFace = {};
      envelope.walls.forEach((wall, i) => {
        const len = nonNegative(wall.length, `${name} wall ${i + 1} length`);
        const gross = len * H;
        const type = wall.type || 'exterior';
        if (type === 'exterior') {
          const face = orientationOf(wall.orientation, `${name} wall ${i + 1}`);
          const u = pick(U.wall, wall.construction || defaultWall, `${name} wall ${i + 1} construction`);
          wallByFace[face] = wallByFace[face] || { gross: 0, u };
          wallByFace[face].gross += gross;
        } else if (type === 'partition_unconditioned') {
          lines.partitions.push({ label: 'Partition to unconditioned space', area: gross, u: U.partition, td: dtAdjacent, btuh: gross * U.partition * dtAdjacent });
        } else if (type !== 'partition_conditioned') {
          throw new Error(`${name} wall ${i + 1}: unknown type "${type}"`);
        }
      });

      Object.entries(wallByFace).forEach(([face, w]) => {
        const glass = glassByFace[face] || 0;
        if (glass > w.gross) warnings.push(`${name}: ${face} glass (${glass} ft²) is larger than the ${face} wall (${w.gross.toFixed(0)} ft²); wall area taken as zero.`);
        const net = Math.max(0, w.gross - glass);
        const td = etd(face, cond);
        lines.walls.push({ label: `Wall – ${face}`, area: net, u: w.u, td, btuh: net * w.u * td });
      });
      Object.keys(glassByFace).forEach((face) => {
        if (!wallByFace[face]) warnings.push(`${name}: glass faces ${face} but there is no external ${face} wall.`);
      });

      const above = room.above || 'conditioned';
      if (above === 'roof_exposed' || above === 'roof_insulated') {
        const u = U.roof[above];
        const td = etd('roof', cond);
        lines.roof.push({ label: above === 'roof_exposed' ? 'Roof – exposed RCC' : 'Roof – insulated', area, u, td, btuh: area * u * td });
      } else if (above === 'unconditioned') {
        lines.ceiling.push({ label: 'Ceiling to unconditioned space', area, u: U.slab, td: dtAdjacent, btuh: area * U.slab * dtAdjacent });
      } else if (above !== 'conditioned') {
        throw new Error(`${name}: unknown space above "${above}"`);
      }

      // The consultant sheet counts slab-on-ground like a floor over unconditioned space (ΔT − 5 °F).
      const below = room.below || 'conditioned';
      if (below === 'unconditioned' || below === 'ground') {
        const label = below === 'ground' ? 'Floor on ground' : 'Floor over unconditioned space';
        lines.floor.push({ label, area, u: U.slab, td: dtAdjacent, btuh: area * U.slab * dtAdjacent });
      } else if (below !== 'conditioned') {
        throw new Error(`${name}: unknown space below "${below}"`);
      }
    }

    // Internal loads
    const lightingW = area * (room.lightingWattsPerSqft ?? s.lightingWattsPerSqft);
    const equipmentW = nonNegative(room.equipmentWatts ?? 0, `${name} equipment watts`);
    const kitchenW = nonNegative(room.kitchenWatts ?? 0, `${name} kitchen watts`);
    const internal = {
      peopleSensible: { count: occupants, per: s.peopleSensible, btuh: occupants * s.peopleSensible },
      peopleLatent: { count: occupants, per: s.peopleLatent, btuh: occupants * s.peopleLatent },
      lighting: { watts: lightingW, factor: s.lightingFactor, btuh: lightingW * BTU_PER_WATT * s.lightingFactor },
      equipment: { watts: equipmentW, btuh: equipmentW * BTU_PER_WATT },
      kitchenSensible: { watts: kitchenW, share: s.kitchenSensibleShare, btuh: kitchenW * BTU_PER_WATT * s.kitchenSensibleShare },
      kitchenLatent: { watts: kitchenW, share: 1 - s.kitchenSensibleShare, btuh: kitchenW * BTU_PER_WATT * (1 - s.kitchenSensibleShare) },
    };

    // Air
    const c = room.components || {};
    const infiltrationCfm = c.infiltrationCfm != null ? nonNegative(c.infiltrationCfm, `${name} infiltration CFM`) : (volume * s.infiltrationACH) / 60;
    const outsideAirCfm = c.outsideAirCfm != null ? nonNegative(c.outsideAirCfm, `${name} outside air CFM`)
      : occupants * s.freshAirCfmPerPerson + area * s.freshAirCfmPerSqft;
    const bf = s.bypassFactor;
    const air = {
      infiltration: {
        cfm: infiltrationCfm,
        sensible: infiltrationCfm * SENSIBLE_AIR * dt,
        latent: infiltrationCfm * LATENT_AIR * cond.moistureDiff,
      },
      outsideAir: {
        cfm: outsideAirCfm,
        sensible: outsideAirCfm * SENSIBLE_AIR * dt,
        latent: outsideAirCfm * LATENT_AIR * cond.moistureDiff,
      },
    };

    const sum = (arr) => arr.reduce((t, l) => t + l.btuh, 0);
    const solar = sum(lines.solar);
    const wallTrans = sum(lines.walls);
    const glassTrans = sum(lines.glass);
    const partitionTrans = sum(lines.partitions);
    const roofTrans = sum(lines.roof);
    const ceilingTrans = sum(lines.ceiling);
    const floorTrans = sum(lines.floor);

    // As on the E-20 sheet, the outside air that bypasses the coil is part of the room sub-total.
    const oaBypassSensible = air.outsideAir.sensible * bf;
    const oaBypassLatent = air.outsideAir.latent * bf;
    const roomSensibleSubtotal = solar + wallTrans + glassTrans + partitionTrans + roofTrans + ceilingTrans + floorTrans +
      air.infiltration.sensible + oaBypassSensible +
      internal.peopleSensible.btuh + internal.lighting.btuh + internal.equipment.btuh + internal.kitchenSensible.btuh;
    const roomLatentSubtotal = air.infiltration.latent + oaBypassLatent + internal.peopleLatent.btuh + internal.kitchenLatent.btuh;

    const sf = s.safetyFactor;
    const sfSensible = s.sensibleSafetyFactor ?? sf;
    const ersh = roomSensibleSubtotal * (1 + sfSensible);
    const sfLatent = s.latentSafetyFactor ?? sf;
    const sfOutsideAir = s.outsideAirSafetyFactor ?? sf;
    const erlh = roomLatentSubtotal * (1 + sfLatent);
    const oaHeatSensible = air.outsideAir.sensible * (1 - bf) * (1 + sfOutsideAir);
    const oaHeatLatent = air.outsideAir.latent * (1 - bf) * (1 + sfOutsideAir);
    const outsideAirHeat = oaHeatSensible + oaHeatLatent;

    const grandTotal = ersh + erlh + outsideAirHeat;
    const tr = grandTotal / BTU_PER_TR;
    const eshf = ersh + erlh > 0 ? ersh / (ersh + erlh) : 1;
    const dehumidifiedRise = (1 - bf) * (s.insideDBT - s.adp);
    const supplyCfm = dehumidifiedRise > 0 ? ersh / (SENSIBLE_AIR * dehumidifiedRise) : 0;

    return {
      name,
      floor: room.floor || '',
      dimensions: { length: L, width: W, height: H, area, volume },
      occupants,
      assumedEnvelope,
      conditions: cond,
      settings: s,
      lines,
      internal,
      air,
      totals: {
        solar, wallTrans, glassTrans, partitionTrans, roofTrans, ceilingTrans, floorTrans,
        roomSensibleSubtotal, roomLatentSubtotal,
        oaBypassSensible, oaBypassLatent, ersh, erlh,
        oaHeatSensible, oaHeatLatent, outsideAirHeat,
        grandTotal, tr, eshf, dehumidifiedRise, supplyCfm,
        cfmPerTR: tr > 0 ? supplyCfm / tr : 0,
        sqftPerTR: tr > 0 ? area / tr : 0,
        recommendedTR: recommendTR(tr),
      },
      warnings,
    };
  }

  /** Runs every room and adds per-floor and building totals (no diversity applied). */
  function calculateProject(project) {
    const rooms = (project.rooms || []).map((r) => calculateRoom(r, project));
    const floors = {};
    const blank = () => ({ rooms: 0, area: 0, ersh: 0, erlh: 0, outsideAirHeat: 0, grandTotal: 0, tr: 0, supplyCfm: 0, outsideAirCfm: 0 });
    const building = blank();
    rooms.forEach((r) => {
      const key = r.floor || 'Unassigned';
      floors[key] = floors[key] || blank();
      [floors[key], building].forEach((t) => {
        t.rooms += 1;
        t.area += r.dimensions.area;
        t.ersh += r.totals.ersh;
        t.erlh += r.totals.erlh;
        t.outsideAirHeat += r.totals.outsideAirHeat;
        t.grandTotal += r.totals.grandTotal;
        t.tr += r.totals.tr;
        t.supplyCfm += r.totals.supplyCfm;
        t.outsideAirCfm += r.air.outsideAir.cfm;
      });
    });
    const warnings = [];
    rooms.forEach((r) => r.warnings.forEach((w) => { if (!warnings.includes(w)) warnings.push(w); }));
    return {
      name: project.name || 'Untitled project',
      city: project.city || 'ahmedabad',
      conditions: designConditions(project.city, project.settings),
      settings: Object.assign({}, DEFAULT_SETTINGS, project.settings),
      rooms,
      floors,
      building,
      warnings,
    };
  }

  return {
    CLIMATE, ORIENTATIONS, SOLAR_GAIN_FACTOR, ETD, U, GLASS_SHADING, DEFAULT_SETTINGS, STANDARD_TR, UNCONDITIONED_OFFSET,
    designConditions, assumeEnvelope, calculateRoom, calculateProject, recommendTR,
  };
});
