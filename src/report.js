/*
 * ThermalScan cooling load report.
 *
 * Turns the result of engine.calculateProject() into a self-contained, printable
 * HTML document laid out like the Carrier E-20 / ISHRAE room heat load sheet:
 * a building summary, then one sheet per room, then the design basis and the
 * points to check. Save it as PDF from the browser's print dialog.
 *
 * Works in the browser (window.ThermalScan.report) and in Node via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ThermalScan = Object.assign(root.ThermalScan || {}, { report: api });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const int = (n) => Math.round(n).toLocaleString('en-IN');
  const dec = (n, d = 2) => Number(n).toFixed(d);
  const pct = (n) => `${Math.round(n * 100)}%`;

  const STYLE = `
    *{box-sizing:border-box}
    body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#111;margin:0;padding:24px;background:#fff}
    h1{font-size:18px;margin:0 0 4px} h2{font-size:14px;margin:18px 0 6px;border-bottom:2px solid #0a4d3c;padding-bottom:3px}
    h3{font-size:12px;margin:10px 0 4px;background:#eef3f1;padding:3px 6px}
    .meta{color:#444;margin-bottom:10px}
    table{width:100%;border-collapse:collapse;margin-bottom:6px}
    th,td{border:1px solid #bbb;padding:3px 6px;text-align:right;vertical-align:top}
    th{background:#f4f4f4;font-weight:600}
    th:first-child,td:first-child{text-align:left}
    tr.sub td{font-weight:600;background:#fafafa}
    tr.total td{font-weight:700;background:#0a4d3c;color:#fff}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .kv td{text-align:left} .kv td:first-child{width:55%;color:#444}
    .warn{border:1px solid #e0a100;background:#fff8e1;padding:6px 10px;margin:6px 0}
    .sheet{page-break-before:always}
    .note{color:#555;font-size:10px}
    .toolbar{margin-bottom:12px} .toolbar button{padding:6px 12px;font-size:12px}
    @media print{.toolbar{display:none} body{padding:0} @page{size:A4;margin:12mm}}
  `;

  function sectionRows(rows, cols) {
    return rows.map((r) => `<tr>${cols.map((c, i) => `<td>${i === 0 ? esc(c(r)) : c(r)}</td>`).join('')}</tr>`).join('');
  }

  function roomSheet(r, index) {
    const t = r.totals;
    const c = r.conditions;
    const s = r.settings;
    const sf = pct(s.outsideAirSafetyFactor ?? s.safetyFactor); // shown on outside air rows
    const bf = s.bypassFactor;
    const rows = [];

    rows.push('<tr><th colspan="5">ROOM SENSIBLE HEAT</th></tr>');
    rows.push('<tr><th>Solar gain – glass</th><th>Area ft²</th><th>Gain factor BTU/hr·ft²</th><th>Shading factor</th><th>BTU/hr</th></tr>');
    rows.push(r.lines.solar.length
      ? sectionRows(r.lines.solar, [(l) => l.label, (l) => dec(l.area, 1), (l) => l.factor, (l) => dec(l.shading), (l) => int(l.btuh)])
      : '<tr><td>No glazing</td><td></td><td></td><td></td><td>0</td></tr>');

    const trans = [...r.lines.walls, ...r.lines.roof];
    rows.push('<tr><th>Solar &amp; transmission – walls &amp; roof</th><th>Area ft²</th><th>ETD °F</th><th>U BTU/hr·ft²·°F</th><th>BTU/hr</th></tr>');
    rows.push(trans.length
      ? sectionRows(trans, [(l) => l.label, (l) => dec(l.area, 1), (l) => dec(l.td, 1), (l) => dec(l.u, 3), (l) => int(l.btuh)])
      : '<tr><td>No external walls or roof</td><td></td><td></td><td></td><td>0</td></tr>');

    const cond = [...r.lines.glass, ...r.lines.partitions, ...r.lines.ceiling, ...r.lines.floor];
    rows.push('<tr><th>Transmission – glass, partitions, ceiling, floor</th><th>Area ft²</th><th>ΔT °F</th><th>U BTU/hr·ft²·°F</th><th>BTU/hr</th></tr>');
    rows.push(cond.length
      ? sectionRows(cond, [(l) => l.label, (l) => dec(l.area, 1), (l) => dec(l.td, 1), (l) => dec(l.u, 3), (l) => int(l.btuh)])
      : '<tr><td>None</td><td></td><td></td><td></td><td>0</td></tr>');

    const i = r.internal;
    const a = r.air;
    rows.push('<tr><th>Internal heat &amp; infiltration</th><th colspan="3">Basis</th><th>BTU/hr</th></tr>');
    rows.push(`<tr><td>People</td><td colspan="3">${i.peopleSensible.count} × ${i.peopleSensible.per} BTU/hr</td><td>${int(i.peopleSensible.btuh)}</td></tr>`);
    rows.push(`<tr><td>Lighting</td><td colspan="3">${int(i.lighting.watts)} W × 3.413 × ${i.lighting.factor}</td><td>${int(i.lighting.btuh)}</td></tr>`);
    rows.push(`<tr><td>Equipment</td><td colspan="3">${int(i.equipment.watts)} W × 3.413</td><td>${int(i.equipment.btuh)}</td></tr>`);
    if (i.kitchenSensible.watts) rows.push(`<tr><td>Kitchen equipment</td><td colspan="3">${int(i.kitchenSensible.watts)} W × 3.413 × ${i.kitchenSensible.share}</td><td>${int(i.kitchenSensible.btuh)}</td></tr>`);
    rows.push(`<tr><td>Infiltration</td><td colspan="3">${dec(a.infiltration.cfm, 1)} CFM × ${dec(c.deltaT, 1)} °F × 1.08</td><td>${int(a.infiltration.sensible)}</td></tr>`);
    rows.push(`<tr><td>Outside air bypassing coil</td><td colspan="3">${dec(a.outsideAir.cfm, 1)} CFM × ${dec(c.deltaT, 1)} °F × ${bf} BF × 1.08</td><td>${int(t.oaBypassSensible)}</td></tr>`);
    rows.push(`<tr class="sub"><td>Room sensible sub-total</td><td colspan="3"></td><td>${int(t.roomSensibleSubtotal)}</td></tr>`);
    rows.push(`<tr><td>Safety factor</td><td colspan="3">${pct(s.sensibleSafetyFactor ?? s.safetyFactor)}</td><td>${int(t.ersh - t.roomSensibleSubtotal)}</td></tr>`);
    rows.push(`<tr class="total"><td>Effective room sensible heat (ERSH)</td><td colspan="3"></td><td>${int(t.ersh)}</td></tr>`);

    rows.push('<tr><th colspan="5">ROOM LATENT HEAT</th></tr>');
    rows.push(`<tr><td>Infiltration</td><td colspan="3">${dec(a.infiltration.cfm, 1)} CFM × ${dec(c.moistureDiff, 2)} gr/lb × 0.68</td><td>${int(a.infiltration.latent)}</td></tr>`);
    rows.push(`<tr><td>Outside air bypassing coil</td><td colspan="3">${dec(a.outsideAir.cfm, 1)} CFM × ${dec(c.moistureDiff, 2)} gr/lb × ${bf} BF × 0.68</td><td>${int(t.oaBypassLatent)}</td></tr>`);
    rows.push(`<tr><td>People</td><td colspan="3">${i.peopleLatent.count} × ${i.peopleLatent.per} BTU/hr</td><td>${int(i.peopleLatent.btuh)}</td></tr>`);
    if (i.kitchenLatent.watts) rows.push(`<tr><td>Kitchen equipment</td><td colspan="3">${int(i.kitchenLatent.watts)} W × 3.413 × ${dec(i.kitchenLatent.share, 2)}</td><td>${int(i.kitchenLatent.btuh)}</td></tr>`);
    rows.push(`<tr class="sub"><td>Room latent sub-total</td><td colspan="3"></td><td>${int(t.roomLatentSubtotal)}</td></tr>`);
    rows.push(`<tr><td>Safety factor</td><td colspan="3">${pct(s.latentSafetyFactor ?? s.safetyFactor)}</td><td>${int(t.erlh - t.roomLatentSubtotal)}</td></tr>`);
    rows.push(`<tr class="total"><td>Effective room latent heat (ERLH)</td><td colspan="3"></td><td>${int(t.erlh)}</td></tr>`);

    rows.push('<tr><th colspan="5">OUTSIDE AIR HEAT</th></tr>');
    rows.push(`<tr><td>Sensible</td><td colspan="3">${dec(a.outsideAir.cfm, 1)} CFM × ${dec(c.deltaT, 1)} °F × (1 − ${bf}) × 1.08 + ${sf}</td><td>${int(t.oaHeatSensible)}</td></tr>`);
    rows.push(`<tr><td>Latent</td><td colspan="3">${dec(a.outsideAir.cfm, 1)} CFM × ${dec(c.moistureDiff, 2)} gr/lb × (1 − ${bf}) × 0.68 + ${sf}</td><td>${int(t.oaHeatLatent)}</td></tr>`);
    rows.push(`<tr class="total"><td>GRAND TOTAL HEAT</td><td colspan="3">ERSH + ERLH + outside air heat</td><td>${int(t.grandTotal)}</td></tr>`);

    const roomWarnings = r.warnings.filter((w) => !c.warnings.includes(w));
    return `
      <section class="sheet">
        <h2>Room ${index + 1}: ${esc(r.name)}${r.floor ? ` <span class="note">(${esc(r.floor)})</span>` : ''}</h2>
        <div class="grid">
          <table class="kv">
            <tr><td>Size (L × W × H)</td><td>${dec(r.dimensions.length, 2)} × ${dec(r.dimensions.width, 2)} × ${dec(r.dimensions.height, 2)} ft</td></tr>
            <tr><td>Floor area / volume</td><td>${dec(r.dimensions.area, 1)} ft² / ${int(r.dimensions.volume)} ft³</td></tr>
            <tr><td>Occupants</td><td>${r.occupants}</td></tr>
            <tr><td>Envelope</td><td>${r.assumedEnvelope ? 'Assumed – check against drawing' : 'From input'}</td></tr>
          </table>
          <table class="kv">
            <tr><td>Outside / inside DB</td><td>${dec(c.outsideDBT, 1)} °F / ${dec(c.insideDBT, 1)} °F at ${c.insideRH}% RH</td></tr>
            <tr><td>ΔT / moisture difference</td><td>${dec(c.deltaT, 1)} °F / ${dec(c.moistureDiff, 2)} gr/lb</td></tr>
            <tr><td>Bypass factor / ADP</td><td>${bf} / ${s.adp} °F</td></tr>
            <tr><td>Outside air / infiltration</td><td>${dec(r.air.outsideAir.cfm, 1)} / ${dec(r.air.infiltration.cfm, 1)} CFM</td></tr>
          </table>
        </div>
        ${roomWarnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
        <table>${rows.join('')}</table>
        <table class="kv">
          <tr><td>Cooling load</td><td><strong>${dec(t.tr)} TR</strong> (${int(t.grandTotal)} BTU/hr, ${dec(t.grandTotal / 3412.14, 2)} kW)</td></tr>
          <tr><td>Recommended unit</td><td><strong>${t.recommendedTR} TR</strong> (next standard size)</td></tr>
          <tr><td>Effective sensible heat factor (ESHF)</td><td>${dec(t.eshf, 3)}</td></tr>
          <tr><td>Dehumidified rise</td><td>(1 − ${bf}) × (${s.insideDBT} − ${s.adp}) = ${dec(t.dehumidifiedRise, 1)} °F</td></tr>
          <tr><td>Supply air (dehumidified CFM)</td><td>ERSH ÷ (1.08 × ${dec(t.dehumidifiedRise, 1)}) = <strong>${int(t.supplyCfm)} CFM</strong></td></tr>
          <tr><td>CFM per TR / ft² per TR</td><td>${int(t.cfmPerTR)} / ${int(t.sqftPerTR)}</td></tr>
        </table>
      </section>`;
  }

  function summary(p) {
    const floorRows = Object.entries(p.floors).map(([floor, f]) => `
      <tr><td>${esc(floor)}</td><td>${f.rooms}</td><td>${int(f.area)}</td><td>${int(f.ersh)}</td><td>${int(f.erlh)}</td><td>${int(f.outsideAirHeat)}</td><td>${int(f.grandTotal)}</td><td>${dec(f.tr)}</td><td>${int(f.supplyCfm)}</td></tr>`).join('');
    const roomRows = p.rooms.map((r, i) => `
      <tr><td>${i + 1}. ${esc(r.name)}${r.assumedEnvelope ? ' *' : ''}</td><td>${esc(r.floor)}</td><td>${int(r.dimensions.area)}</td><td>${int(r.totals.ersh)}</td><td>${int(r.totals.erlh)}</td><td>${int(r.totals.grandTotal)}</td><td>${dec(r.totals.tr)}</td><td>${r.totals.recommendedTR}</td><td>${int(r.totals.supplyCfm)}</td><td>${dec(r.totals.eshf, 2)}</td></tr>`).join('');
    const b = p.building;
    return `
      <h2>Building summary</h2>
      <table>
        <tr><th>Floor</th><th>Rooms</th><th>Area ft²</th><th>ERSH</th><th>ERLH</th><th>OA heat</th><th>Grand total BTU/hr</th><th>TR</th><th>Supply CFM</th></tr>
        ${floorRows}
        <tr class="total"><td>Building</td><td>${b.rooms}</td><td>${int(b.area)}</td><td>${int(b.ersh)}</td><td>${int(b.erlh)}</td><td>${int(b.outsideAirHeat)}</td><td>${int(b.grandTotal)}</td><td>${dec(b.tr)}</td><td>${int(b.supplyCfm)}</td></tr>
      </table>
      <p class="note">Building total is the sum of room peaks with no diversity. Outside air: ${int(b.outsideAirCfm)} CFM. ${b.tr > 0 ? `${int(b.area / b.tr)} ft² per TR.` : ''}</p>
      <h2>Room schedule</h2>
      <table>
        <tr><th>Room</th><th>Floor</th><th>Area ft²</th><th>ERSH</th><th>ERLH</th><th>Grand total BTU/hr</th><th>TR</th><th>Unit TR</th><th>Supply CFM</th><th>ESHF</th></tr>
        ${roomRows}
      </table>
      ${p.rooms.some((r) => r.assumedEnvelope) ? '<p class="note">* External walls and glazing assumed; check against the drawing.</p>' : ''}`;
  }

  function designBasis(p) {
    const s = p.settings;
    const c = p.conditions;
    return `
      <section class="sheet">
        <h2>Design basis</h2>
        <table class="kv">
          <tr><td>Method</td><td>Room-by-room heat load, Carrier E-20 / ISHRAE sheet layout; walls and roof by equivalent temperature difference, glass by peak solar gain factor; outside air split by coil bypass factor.</td></tr>
          <tr><td>Location</td><td>${esc(c.cityName)} – summer design ${dec(c.outsideDBT, 1)} °F DB, moisture difference ${dec(c.moistureDiff, 2)} gr/lb</td></tr>
          <tr><td>Inside design</td><td>${s.insideDBT} °F DB, ${s.insideRH}% RH</td></tr>
          <tr><td>Design hour</td><td>Late afternoon peak (about 4 PM, May, ~23° N). Solar gain factors and ETDs are for this hour; ETDs shifted by (city ΔT − 38 °F).</td></tr>
          <tr><td>U-values (BTU/hr·ft²·°F)</td><td>230 mm brick wall 0.41, glass 0.86, partition 0.41, RCC slab 0.40, insulated roof 0.088</td></tr>
          <tr><td>Glass shading factor</td><td>${esc(s.glassShading)} unless set per window</td></tr>
          <tr><td>Adjacent unconditioned spaces, slab on ground</td><td>ΔT − 5 °F</td></tr>
          <tr><td>People</td><td>${s.peopleSensible} sensible + ${s.peopleLatent} latent BTU/hr per person</td></tr>
          <tr><td>Lighting</td><td>${s.lightingWattsPerSqft} W/ft² × ${s.lightingFactor}</td></tr>
          <tr><td>Ventilation / infiltration</td><td>${s.freshAirCfmPerPerson} CFM per person + ${s.freshAirCfmPerSqft} CFM/ft² / ${s.infiltrationACH} air changes per hour</td></tr>
          <tr><td>Bypass factor / ADP</td><td>${s.bypassFactor} / ${s.adp} °F</td></tr>
          <tr><td>Safety factor</td><td>${pct(s.safetyFactor)} on room sensible, room latent and outside air heat</td></tr>
        </table>
        ${p.warnings.length ? `<h2>Points to check</h2>${p.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}` : ''}
        <p class="note">Preliminary design calculation generated by ThermalScan, a free, open-source tool. Confirm inputs against the drawings and have a qualified HVAC engineer review before equipment selection.</p>
      </section>`;
  }

  /** @param {object} project result of engine.calculateProject() */
  function renderReport(project, options = {}) {
    const date = options.date || new Date().toISOString().slice(0, 10);
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cooling load report – ${esc(project.name)}</title><style>${STYLE}</style></head>
<body>
  <div class="toolbar"><button onclick="window.print()">Print / save as PDF</button></div>
  <h1>Cooling Load Calculation Report</h1>
  <div class="meta">${esc(project.name)} · ${esc(project.conditions.cityName)} · ${esc(date)}</div>
  <table class="kv" style="width:60%">
    <tr><td>Total cooling load</td><td><strong>${dec(project.building.tr)} TR</strong> (${int(project.building.grandTotal)} BTU/hr)</td></tr>
    <tr><td>Conditioned area</td><td>${int(project.building.area)} ft² in ${project.building.rooms} rooms</td></tr>
    <tr><td>Supply air / outside air</td><td>${int(project.building.supplyCfm)} / ${int(project.building.outsideAirCfm)} CFM</td></tr>
  </table>
  ${summary(project)}
  ${project.rooms.map(roomSheet).join('')}
  ${designBasis(project)}
</body></html>`;
  }

  return { renderReport, escapeHtml: esc };
});
