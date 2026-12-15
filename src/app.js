/*
 * The page: upload, review table, results, report and CSV export.
 * Classic script loaded by index.html after src/*.js; the functions named in
 * the page's onclick attributes stay global.
 */
'use strict';

if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
}
const { engine, report, reader, pipeline } = window.ThermalScan;
const { FLOOR_NAMES } = pipeline;
const FACING_OPTIONS = [
    ['west', 'W + S corner'], ['north', 'N + W corner'], ['east', 'E + N corner'], ['south', 'S + E corner'],
    ['northwest', 'NW + SW corner'], ['southwest', 'SW + SE corner'], ['northeast', 'NE + NW corner'], ['southeast', 'SE + NE corner'],
    ['internal', 'No external wall']
];
const DRAWING_FACING = ['drawing', 'From drawing'];
const ABOVE_OPTIONS = [
    ['auto', 'Auto (from drawings)'], ['conditioned', 'AC room above'], ['roof_exposed', 'Roof – exposed'],
    ['roof_insulated', 'Roof – insulated'], ['unconditioned', 'Non-AC space above']
];
const CATEGORY_NAMES = {
    hot_dry: 'Hot & dry', warm_humid: 'Warm & humid', composite: 'Composite',
    moderate: 'Moderate', coastal_humid: 'Coastal humid', cold: 'Cold'
};

let files = [];        // { id, name, status, plans }
let reviewRooms = [];  // rows of the review table
let project = null;    // last engine.calculateProject() result
let chart = null;

// City list from the engine's climate data.
(function fillCities() {
    const select = document.getElementById('citySelect');
    const groups = {};
    Object.entries(engine.CLIMATE).forEach(([key, c]) => {
        (groups[c.category] = groups[c.category] || []).push([key, c]);
    });
    Object.entries(CATEGORY_NAMES).forEach(([cat, label]) => {
        if (!groups[cat]) return;
        const og = document.createElement('optgroup');
        og.label = label;
        groups[cat].forEach(([key, c]) => {
            const o = document.createElement('option');
            o.value = key;
            o.textContent = `${c.name} (${c.outsideDBT}°F)`;
            og.appendChild(o);
        });
        select.appendChild(og);
    });
    select.value = 'ahmedabad';
})();

function setStep(step) {
    for (let i = 1; i <= 4; i++) {
        const el = document.getElementById(`step${i}`);
        el.classList.toggle('completed', i < step);
        el.classList.toggle('active', i === step);
    }
}

// ---------------- Upload ----------------
const uploadZone = document.getElementById('uploadZone');
const fileInput = document.getElementById('fileInput');
uploadZone.addEventListener('click', () => fileInput.click());
uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); uploadZone.classList.add('dragover'); });
uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    handleFiles(Array.from(e.dataTransfer.files));
});
fileInput.addEventListener('change', (e) => { handleFiles(Array.from(e.target.files)); fileInput.value = ''; });

function renderFiles() {
    const list = document.getElementById('filesList');
    list.innerHTML = '';
    files.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'file-row';
        row.innerHTML = '<div><div class="file-name"></div><div class="file-status"></div></div><button class="btn btn-secondary btn-small">Remove</button>';
        row.querySelector('.file-name').textContent = '📄 ' + f.name;
        row.querySelector('.file-status').textContent = f.status;
        row.querySelector('button').onclick = () => removeFile(f.id);
        list.appendChild(row);
    });
    document.getElementById('uploadTitle').textContent = files.length ? `${files.length} file(s) uploaded` : 'Drop your floor plans here';
    document.getElementById('uploadHint').textContent = files.length ? 'Drop or click to add more floors' : 'or click to browse files';
    document.getElementById('toReviewBtn').classList.toggle('hidden', reviewRooms.length === 0);
}

async function handleFiles(list) {
    const accepted = list.filter(f => f.type === 'application/pdf' || f.type.startsWith('image/'));
    for (const file of accepted) {
        const f = { id: Date.now() + '_' + Math.random().toString(36).slice(2, 9), name: file.name, status: 'Reading…' };
        files.push(f);
        renderFiles();
        try {
            const result = await reader.readDrawing(file, (msg) => { f.status = msg; renderFiles(); });
            result.rooms.forEach(r => {
                r.fileId = f.id;
                reviewRooms.push(r);
            });
            f.plans = result.plans;
            if (result.north && !northTouched) {
                document.getElementById('northSelect').value = result.north;
                document.getElementById('northNote').textContent = 'Read from the north arrow on the drawing.';
            }
            stackFloors();
            const ac = result.rooms.filter(r => r.include).length;
            const fromPlan = result.rooms.filter(r => r.include && r.envelope).length;
            f.status = `✅ ${result.rooms.length} room(s) found, ${ac} air-conditioned${result.ocr ? ' (read by OCR)' : ''}` +
                result.warnings.map(w => ` · ⚠️ ${w}`).join('') +
                (result.geometry ? ` · walls and glass read for ${fromPlan} of ${ac}` : ' · no wall or window layers: set walls and glass by hand') +
                (result.missingSizes.length ? ` · labels without a size: ${result.missingSizes.join(', ')}` : '');
        } catch (err) {
            console.error(err);
            f.status = `⚠️ ${err.message}`;
        }
        renderFiles();
        renderReview();
    }
    if (reviewRooms.length) showReview();
}

let northTouched = false;
document.getElementById('northSelect').addEventListener('change', () => {
    northTouched = true;
    document.getElementById('northNote').textContent = 'Set by hand.';
    renderReview();
});

/** What is above each room, from the floor plans lined up on one another. */
function stackFloors() {
    pipeline.stackFloors(files.flatMap(f => f.plans || []), reviewRooms);
}

function removeFile(id) {
    files = files.filter(f => f.id !== id);
    reviewRooms = reviewRooms.filter(r => r.fileId !== id);
    stackFloors();
    renderFiles();
    renderReview();
}

// ---------------- Review ----------------
function options(list, selected) {
    return list.map(([v, label]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${label}</option>`).join('');
}

function addManualRoom() {
    reviewRooms.push({
        fileId: null, include: true, name: `Room ${reviewRooms.length + 1}`, type: 'bedroom', floor: 'ground',
        length: 14, width: 12, height: 12, occupants: 2, equipmentWatts: 100,
        facing: 'west', windowToWallRatio: 0.2, above: 'auto', sizeText: 'added by hand'
    });
    renderFiles();
    renderReview();
    showReview();
}

function showReview() {
    document.getElementById('reviewSection').classList.remove('hidden');
    setStep(2);
    document.getElementById('reviewSection').scrollIntoView({ behavior: 'smooth' });
}

function drawingEnvelope(r) {
    return pipeline.drawingEnvelope(r, document.getElementById('northSelect').value);
}

function glassText(r) {
    const env = drawingEnvelope(r);
    const area = env.windows.reduce((s, w) => s + w.area, 0);
    const faces = env.walls.filter(w => w.type === 'exterior').map(w => w.orientation[0].toUpperCase() + (w.orientation.length > 5 ? w.orientation[5].toUpperCase() : ''));
    return `${Math.round(area)} ft² · outside ${faces.join(' ') || 'none'}`;
}

function drawingNote(r) {
    const parts = [r.sizeText || ''];
    if (r.aboveAuto) parts.push('above: ' + ({ conditioned: 'AC room', unconditioned: 'non-AC space', roof_exposed: 'roof' })[r.aboveAuto]);
    return parts.filter(Boolean).join(' · ');
}

function renderReview() {
    const body = document.getElementById('reviewBody');
    body.innerHTML = reviewRooms.map((r, i) => `
        <tr class="${r.include ? '' : 'excluded'}">
            <td><input type="checkbox" data-i="${i}" data-k="include" ${r.include ? 'checked' : ''}></td>
            <td><input type="text" data-i="${i}" data-k="name" class="name"></td>
            <td><select data-i="${i}" data-k="floor">${options(Object.entries(FLOOR_NAMES), r.floor)}</select></td>
            <td><input type="number" step="0.25" min="1" data-i="${i}" data-k="length" value="${r.length}"></td>
            <td><input type="number" step="0.25" min="1" data-i="${i}" data-k="width" value="${r.width}"></td>
            <td><input type="number" step="0.5" min="7" data-i="${i}" data-k="height" value="${r.height}"></td>
            <td><input type="number" step="1" min="0" data-i="${i}" data-k="occupants" value="${r.occupants}"></td>
            <td><select data-i="${i}" data-k="facing">${options(r.envelope ? [DRAWING_FACING, ...FACING_OPTIONS] : FACING_OPTIONS, r.facing)}</select></td>
            <td>${r.facing === 'drawing' ? `<span style="color: var(--text-tertiary); white-space: nowrap;">${glassText(r)}</span>` : `<input type="number" step="5" min="0" max="100" data-i="${i}" data-k="glassPct" value="${Math.round(r.windowToWallRatio * 100)}">`}</td>
            <td><select data-i="${i}" data-k="above">${options(ABOVE_OPTIONS, r.above)}</select></td>
            <td><input type="number" step="50" min="0" data-i="${i}" data-k="equipmentWatts" value="${r.equipmentWatts}"></td>
            <td class="muted"></td>
            <td><button class="row-delete" data-i="${i}" title="Remove row">✕</button></td>
        </tr>`).join('');
    // Text read from a drawing goes in as values, never as HTML.
    body.querySelectorAll('input.name').forEach(el => { el.value = reviewRooms[+el.dataset.i].name; });
    body.querySelectorAll('td.muted').forEach((el, i) => { el.textContent = drawingNote(reviewRooms[i]); });
    const n = reviewRooms.filter(r => r.include).length;
    document.getElementById('reviewCount').textContent = `${n} of ${reviewRooms.length} rooms selected for air conditioning`;
}

document.getElementById('reviewBody').addEventListener('change', (e) => {
    const el = e.target;
    const r = reviewRooms[+el.dataset.i];
    if (!r) return;
    const k = el.dataset.k;
    if (k === 'include') { r.include = el.checked; renderReview(); return; }
    if (k === 'facing') { r.facing = el.value; renderReview(); return; }
    if (['length', 'width', 'height', 'occupants', 'equipmentWatts', 'glassPct'].includes(k)) {
        const n = el.valueAsNumber;
        if (!Number.isFinite(n) || n < 0) {
            // Blank or not a number: keep the last good value rather than calculate with 0.
            el.value = k === 'glassPct' ? Math.round(r.windowToWallRatio * 100) : r[k];
            return;
        }
        if (k === 'glassPct') r.windowToWallRatio = Math.min(100, n) / 100;
        else r[k] = n;
        if (k === 'height') renderReview(); // glass from the drawing depends on the height
        return;
    }
    r[k] = el.value;
});
document.getElementById('reviewBody').addEventListener('click', (e) => {
    if (!e.target.classList.contains('row-delete')) return;
    reviewRooms.splice(+e.target.dataset.i, 1);
    renderReview();
    renderFiles();
});

// ---------------- Calculate ----------------
function calculateAll() {
    if (!reviewRooms.some(r => r.include)) {
        alert('Tick at least one room to air-condition.');
        return;
    }
    try {
        project = pipeline.buildProject(reviewRooms, {
            name: document.getElementById('projectName').value.trim() || 'Cooling load calculation',
            city: document.getElementById('citySelect').value,
            glassShading: document.getElementById('glassType').value,
            wallConstruction: document.getElementById('wallType').value,
            north: document.getElementById('northSelect').value
        });
    } catch (err) {
        alert(err.message);
        return;
    }
    showResults();
}

const int = (n) => Math.round(n).toLocaleString('en-IN');

function showResults() {
    const b = project.building;
    document.getElementById('totalTR').textContent = b.tr.toFixed(1);
    document.getElementById('totalBTU').textContent = int(b.grandTotal);
    document.getElementById('totalArea').textContent = int(b.area);
    document.getElementById('totalRooms').textContent = b.rooms;
    document.getElementById('totalCFM').textContent = int(b.supplyCfm);
    const floors = Object.keys(project.floors).length;
    document.getElementById('resultsSummary').textContent =
        `${b.rooms} rooms on ${floors} floor(s) · ${project.conditions.cityName} (${project.conditions.outsideDBT}°F design) · ${b.tr > 0 ? int(b.area / b.tr) : 0} sq.ft per TR`;

    const body = document.getElementById('scheduleBody');
    body.innerHTML = '';
    project.rooms.forEach((r) => {
        const tr = document.createElement('tr');
        [r.name + (r.assumedEnvelope ? ' *' : ''), r.floor, int(r.dimensions.area), int(r.totals.ersh), int(r.totals.erlh),
            int(r.totals.grandTotal), r.totals.tr.toFixed(2), r.totals.recommendedTR, int(r.totals.supplyCfm)]
            .forEach((v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
        body.appendChild(tr);
    });
    document.getElementById('warningsNote').textContent = project.rooms.some(r => r.assumedEnvelope)
        ? '* External walls and glass assumed from your corner and glass % choices. The report lists the points to check.'
        : 'Room-by-room results. Open the report for the full E-20 sheets.';

    drawChart();
    document.getElementById('resultsSection').classList.remove('hidden');
    setStep(4);
    document.getElementById('resultsSection').scrollIntoView({ behavior: 'smooth' });
}

function breakdown() {
    const sum = (f) => project.rooms.reduce((t, r) => t + f(r), 0);
    const sf = (r) => r.totals.ersh / Math.max(1, r.totals.roomSensibleSubtotal);
    const sfl = (r) => r.totals.erlh / Math.max(1, r.totals.roomLatentSubtotal);
    return [
        ['Solar gain – glass', sum(r => r.totals.solar * sf(r))],
        ['Walls & roof', sum(r => (r.totals.wallTrans + r.totals.roofTrans) * sf(r))],
        ['Glass conduction', sum(r => r.totals.glassTrans * sf(r))],
        ['Partitions, ceiling, floor', sum(r => (r.totals.partitionTrans + r.totals.ceilingTrans + r.totals.floorTrans) * sf(r))],
        ['Infiltration', sum(r => r.air.infiltration.sensible * sf(r) + r.air.infiltration.latent * sfl(r))],
        ['Outside air', sum(r => r.totals.outsideAirHeat + r.totals.oaBypassSensible * sf(r) + r.totals.oaBypassLatent * sfl(r))],
        ['People', sum(r => r.internal.peopleSensible.btuh * sf(r) + r.internal.peopleLatent.btuh * sfl(r))],
        ['Lighting', sum(r => r.internal.lighting.btuh * sf(r))],
        ['Equipment', sum(r => r.internal.equipment.btuh * sf(r) + r.internal.kitchenSensible.btuh * sf(r) + r.internal.kitchenLatent.btuh * sfl(r))]
    ];
}

function drawChart() {
    const data = breakdown();
    if (!window.Chart) return;
    if (chart) chart.destroy();
    chart = new Chart(document.getElementById('breakdownChart'), {
        type: 'bar',
        data: {
            labels: data.map(d => d[0]),
            datasets: [{ label: 'BTU/hr', data: data.map(d => Math.round(d[1])), backgroundColor: 'rgba(10, 77, 60, 0.8)', borderRadius: 8 }]
        },
        options: {
            responsive: true,
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${int(c.raw)} BTU/hr` } } },
            scales: { y: { beginAtZero: true, grid: { color: 'rgba(0,0,0,0.05)' } }, x: { grid: { display: false } } }
        }
    });
}

// ---------------- Export ----------------
function openReport() {
    if (!project) return;
    const html = report.renderReport(project);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const win = window.open(url, '_blank');
    if (!win) {
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Cooling_Load_Report.html';
        a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function exportCSV() {
    if (!project) return;
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
        ['Cooling load calculation', project.name],
        ['City', project.conditions.cityName],
        ['Outside / inside design', `${project.conditions.outsideDBT} °F / ${project.conditions.insideDBT} °F, ${project.conditions.insideRH}% RH`],
        ['Date', new Date().toISOString().slice(0, 10)],
        [],
        ['Room', 'Floor', 'Area ft2', 'Height ft', 'People', 'Solar', 'Walls & roof', 'Glass conduction', 'Partitions/ceiling/floor',
            'Room sensible sub-total', 'ERSH', 'Room latent sub-total', 'ERLH', 'Outside air heat', 'Grand total BTU/hr', 'TR', 'Unit TR', 'Supply CFM', 'Outside air CFM', 'ESHF'],
        ...project.rooms.map(r => [r.name, r.floor, r.dimensions.area.toFixed(1), r.dimensions.height, r.occupants,
            Math.round(r.totals.solar), Math.round(r.totals.wallTrans + r.totals.roofTrans), Math.round(r.totals.glassTrans),
            Math.round(r.totals.partitionTrans + r.totals.ceilingTrans + r.totals.floorTrans),
            Math.round(r.totals.roomSensibleSubtotal), Math.round(r.totals.ersh), Math.round(r.totals.roomLatentSubtotal), Math.round(r.totals.erlh),
            Math.round(r.totals.outsideAirHeat), Math.round(r.totals.grandTotal), r.totals.tr.toFixed(2), r.totals.recommendedTR,
            Math.round(r.totals.supplyCfm), Math.round(r.air.outsideAir.cfm), r.totals.eshf.toFixed(3)]),
        [],
        ['Building total', '', project.building.area.toFixed(0), '', '', '', '', '', '', '', Math.round(project.building.ersh), '',
            Math.round(project.building.erlh), Math.round(project.building.outsideAirHeat), Math.round(project.building.grandTotal),
            project.building.tr.toFixed(2), '', Math.round(project.building.supplyCfm), Math.round(project.building.outsideAirCfm)]
    ];
    const csv = rows.map(r => r.map(q).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Cooling_Load_${project.name.replace(/[^\w]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function backToReview() {
    showReview();
}

function startOver() {
    if (!confirm('Clear all rooms and start a new project?')) return;
    files = [];
    reviewRooms = [];
    project = null;
    renderFiles();
    renderReview();
    document.getElementById('reviewSection').classList.add('hidden');
    document.getElementById('resultsSection').classList.add('hidden');
    setStep(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

renderFiles();
