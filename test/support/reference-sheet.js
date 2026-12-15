'use strict';
// The consultant E-20 sheet fixture as engine rooms. Shared by the calibration
// test and the golden cases, so the recipe for rebuilding the reference report
// lives in one place.
const fixture = require('../fixtures/reference-bungalow.json');

// Known differences between the sheet and the engine, by sheet number.
const KNOWN = {
  // The sheet enters −43.5 ft² of west wall; the engine does not accept negative areas.
  12: { tolerance: { all: 0.01 }, clampNegativeWalls: true },
  // The sheet takes 5% of kitchen equipment watts as latent BTU/hr; the engine converts watts to BTU/hr first.
  5: { tolerance: { erlh: 0.04, all: 0.002 } },
};

function sheetRoom(r) {
  const known = KNOWN[r.sheet] || {};
  const components = JSON.parse(JSON.stringify(r.components));
  if (known.clampNegativeWalls) components.walls = components.walls.map((w) => ({ ...w, area: Math.max(0, w.area) }));
  const side = Math.sqrt(r.area);
  return {
    name: r.name, floor: r.floor, length: side, width: side, area: r.area, height: r.height,
    occupants: r.occupants, lightingWattsPerSqft: r.lightingWattsPerSqft,
    equipmentWatts: r.equipmentWatts, kitchenWatts: r.kitchenWatts,
    components,
    settings: { sensibleSafetyFactor: r.safety.sensible, latentSafetyFactor: r.safety.latent, outsideAirSafetyFactor: r.safety.outsideAir },
  };
}

/** Input for engine.calculateProject() that reproduces the whole sheet. */
function sheetProject(name = 'Reference bungalow (consultant inputs)') {
  return { name, city: fixture.city, settings: fixture.settings, rooms: fixture.rooms.map(sheetRoom) };
}

module.exports = { fixture, KNOWN, sheetRoom, sheetProject };
