/*
 * One line per room of an engine project, as a Markdown table: the evidence
 * a reviewer reads in a pull request or in the command line tool's output.
 *
 *   roomFacts(room)                    plain numbers for one calculated room
 *   summarise(project, { sheet, names, north })
 *     sheet: a consultant sheet fixture ({ rooms: [{ sheet, expected: { tr } }] })
 *     names: { "<engine floor name>": { "<room name>": <sheet number> } }
 *
 * Works in the browser (window.ThermalScan.summary) and in Node via require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ThermalScan = Object.assign(root.ThermalScan || {}, { summary: factory() });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SHORT = { north: 'N', northeast: 'NE', east: 'E', southeast: 'SE', south: 'S', southwest: 'SW', west: 'W', northwest: 'NW' };

  /** The numbers that describe one calculated room. */
  function roomFacts(r) {
    const faces = r.lines.walls.map((w) => SHORT[w.label.replace(/^Wall – /, '')]).filter(Boolean);
    return {
      floor: r.floor,
      name: r.name,
      area: r.dimensions.area,
      height: r.dimensions.height,
      envelope: r.assumedEnvelope ? 'assumed' : 'given',
      glass: r.lines.solar.reduce((t, l) => t + l.area, 0),
      outside: faces.join(' '),
      roof: r.lines.roof.length > 0,
      ersh: r.totals.ersh,
      erlh: r.totals.erlh,
      tr: r.totals.tr,
    };
  }

  const int = (n) => Math.round(n).toLocaleString('en-US');
  const pct = (a, b) => `${a >= b ? '+' : ''}${((a / b - 1) * 100).toFixed(1)}%`;

  function sheetRoomFor(r, sheet, names) {
    if (!sheet || !names) return null;
    const number = (names[r.floor] || {})[r.name];
    return number ? sheet.rooms.find((s) => s.sheet === number) || null : null;
  }

  function summarise(project, options = {}) {
    const { sheet, names, north } = options;
    const compare = Boolean(sheet && names);
    const head = ['Floor', 'Room', 'Area ft²', 'Glass ft²', 'Outside walls', 'Roof', 'ERSH', 'ERLH', 'TR'];
    if (compare) head.push('Sheet TR', 'Diff');
    const lines = [
      [project.name, project.conditions.cityName, north ? `north ${north}` : '', `${project.building.rooms} rooms`, `${project.building.tr.toFixed(2)} TR`].filter(Boolean).join(' · '),
      '',
      `| ${head.join(' | ')} |`,
      `| ${head.map(() => '---').join(' | ')} |`,
    ];
    let ours = 0;
    let theirs = 0;
    project.rooms.forEach((r) => {
      const f = roomFacts(r);
      const cells = [f.floor, f.name + (f.envelope === 'assumed' ? ' *' : ''), int(f.area), int(f.glass), f.outside || '–', f.roof ? 'yes' : '', int(f.ersh), int(f.erlh), f.tr.toFixed(2)];
      if (compare) {
        const s = sheetRoomFor(r, sheet, names);
        if (s) {
          ours += f.tr;
          theirs += s.expected.tr;
        }
        cells.push(s ? s.expected.tr.toFixed(2) : '', s ? pct(f.tr, s.expected.tr) : '');
      }
      lines.push(`| ${cells.join(' | ')} |`);
    });
    if (project.rooms.some((r) => r.assumedEnvelope)) lines.push('', '\\* walls and glass assumed, not read from the drawing');
    if (compare && theirs > 0) {
      lines.push('', `Rooms on the sheet: ${ours.toFixed(2)} TR here against ${theirs.toFixed(2)} TR on the sheet (${pct(ours, theirs)}).`);
    }
    return lines.join('\n');
  }

  return { roomFacts, summarise };
});
