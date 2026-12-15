'use strict';
// Builds every golden case and turns it into the two kept files:
// <case>.json (numbers, compared by the test) and <case>.md (the table people read).
const cases = require('./cases.js');
const { roomFacts, summarise } = require('../../src/summary.js');

const round = (n) => Math.round(n * 1000) / 1000;

function facts(project) {
  const b = project.building;
  return {
    building: { rooms: b.rooms, area: round(b.area), ersh: round(b.ersh), erlh: round(b.erlh), outsideAirHeat: round(b.outsideAirHeat), grandTotal: round(b.grandTotal), tr: round(b.tr), supplyCfm: round(b.supplyCfm) },
    rooms: project.rooms.map((r) => {
      const f = roomFacts(r);
      return { ...f, area: round(f.area), glass: round(f.glass), ersh: round(f.ersh), erlh: round(f.erlh), tr: round(f.tr), supplyCfm: round(r.totals.supplyCfm) };
    }),
    warnings: project.warnings,
  };
}

async function buildAll() {
  const out = [];
  for (const c of cases) {
    const { project, summary } = await c.build();
    out.push({ ...c, project, json: facts(project), md: `<!-- ${c.about} Rebuild with: npm run golden -- --update -->\n\n${summarise(project, summary)}\n` });
  }
  return out;
}

module.exports = { buildAll, facts };
