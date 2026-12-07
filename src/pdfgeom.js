/*
 * ThermalScan PDF geometry: pulls line segments out of a pdf.js operator list,
 * tagged with the CAD layer (optional content group) they are drawn on, such
 * as "wall", "win." or "A-Door". Works in the browser and in Node with the
 * same pdf.js API.
 *
 *   const segments = await extractSegments(page, pdfjsLib.OPS, layerNames)
 *
 * Coordinates are page units with y measured downward from the top, matching
 * drawing.fromPdfTextContent().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ThermalScan = Object.assign(root.ThermalScan || {}, { pdfgeom: api });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function multiply(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
    ];
  }

  function apply(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  /**
   * @param {object} opList   result of page.getOperatorList()
   * @param {object} OPS      pdfjsLib.OPS
   * @param {number[]} viewportTransform  page.getViewport({ scale: 1 }).transform
   * @param {object} layerNames  optional content id -> name
   * @returns {Array<{x1,y1,x2,y2,layer}>}
   */
  function segmentsFromOperatorList(opList, OPS, viewportTransform, layerNames = {}) {
    const out = [];
    let ctm = viewportTransform.slice();
    const stack = [];
    const layers = [];
    const currentLayer = () => {
      for (let i = layers.length - 1; i >= 0; i--) if (layers[i]) return layers[i];
      return '';
    };
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = multiply(ctm, args);
      else if (fn === OPS.beginMarkedContentProps) {
        const props = args && args[1];
        const id = props && (props.id || (props.type === 'OCG' && props.id));
        layers.push(args && args[0] === 'OC' && id ? (layerNames[id] || id) : null);
      } else if (fn === OPS.beginMarkedContent) layers.push(null);
      else if (fn === OPS.endMarkedContent) layers.pop();
      else if (fn === OPS.constructPath) {
        const [ops, coords] = args;
        const layer = currentLayer();
        let j = 0;
        let start = null;
        let cur = null;
        const seg = (a, b) => {
          if (a[0] === b[0] && a[1] === b[1]) return;
          out.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], layer });
        };
        for (const op of ops) {
          if (op === OPS.moveTo) {
            cur = apply(ctm, coords[j], coords[j + 1]); start = cur; j += 2;
          } else if (op === OPS.lineTo) {
            const p = apply(ctm, coords[j], coords[j + 1]); j += 2;
            if (cur) seg(cur, p);
            cur = p;
          } else if (op === OPS.curveTo) {
            const p = apply(ctm, coords[j + 4], coords[j + 5]); j += 6;
            if (cur) seg(cur, p);
            cur = p;
          } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
            const p = apply(ctm, coords[j + 2], coords[j + 3]); j += 4;
            if (cur) seg(cur, p);
            cur = p;
          } else if (op === OPS.closePath) {
            if (cur && start) seg(cur, start);
            cur = start;
          } else if (op === OPS.rectangle) {
            const [x, y, w, h] = coords.slice(j, j + 4); j += 4;
            const a = apply(ctm, x, y); const b = apply(ctm, x + w, y);
            const c = apply(ctm, x + w, y + h); const d = apply(ctm, x, y + h);
            seg(a, b); seg(b, c); seg(c, d); seg(d, a);
            cur = a; start = a;
          }
        }
      }
    }
    return out;
  }

  /** Reads a pdf.js page: segments tagged with layer names. */
  async function extractSegments(pdf, page, OPS) {
    const layerNames = {};
    try {
      const config = await pdf.getOptionalContentConfig();
      const groups = config && config.getGroups ? config.getGroups() : null;
      if (groups) Object.entries(groups).forEach(([id, g]) => { layerNames[id] = g.name || id; });
    } catch (e) { /* no layers */ }
    const opList = await page.getOperatorList();
    const viewport = page.getViewport({ scale: 1 });
    return segmentsFromOperatorList(opList, OPS, viewport.transform, layerNames);
  }

  return { segmentsFromOperatorList, extractSegments };
});
