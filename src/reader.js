/*
 * ThermalScan drawing reader for the browser.
 *
 * - Text: positioned text from a PDF (pdf.js) or, for scanned pages and
 *   images, from OCR (Tesseract.js, loaded only when needed), turned into
 *   rooms by src/drawing.js.
 * - Geometry: for CAD PDFs that keep their layers, wall, window and door
 *   lines (src/pdfgeom.js) give each room's outside walls and glass
 *   (src/envelope.js), and the floors stacked on one another tell what is
 *   above each room.
 *
 * Needs window.pdfjsLib and window.ThermalScan.drawing / pdfgeom / pipeline.
 */
(function (root) {
  'use strict';

  const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  let tesseractLoading = null;

  function loadTesseract() {
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    if (!tesseractLoading) {
      tesseractLoading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = TESSERACT_URL;
        script.onload = () => resolve(root.Tesseract);
        script.onerror = () => {
          tesseractLoading = null;
          reject(new Error('Could not load the OCR engine (Tesseract.js). Check your internet connection.'));
        };
        document.head.appendChild(script);
      });
    }
    return tesseractLoading;
  }

  /**
   * Keeps only dark, uncoloured ink. Room names and sizes are printed in
   * black; services, furniture hatching and grid lines are usually coloured
   * or grey and confuse OCR.
   */
  function inkOnly(canvas, threshold = 110) {
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const p = img.data;
    for (let i = 0; i < p.length; i += 4) {
      const v = Math.max(p[i], p[i + 1], p[i + 2]) < threshold ? 0 : 255;
      p[i] = v; p[i + 1] = v; p[i + 2] = v; p[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  async function imageToCanvas(file, minSize = 3000) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`Could not open ${file.name} as an image.`));
        el.src = url;
      });
      const up = Math.min(2, Math.max(1, minSize / Math.max(img.width, img.height)));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * up);
      canvas.height = Math.round(img.height * up);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return { canvas, scale: up };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * OCR of a whole drawing: the page is cut into overlapping tiles (Tesseract
   * reads small text better on smaller images) and read twice, once as
   * scattered text and once as a page layout. Returns one item list per
   * pass, in page units (pixels divided by `scale`).
   */
  async function ocrPasses(canvas, scale, onStatus) {
    const Tesseract = await loadTesseract();
    const worker = await Tesseract.createWorker('eng');
    const TILE = 2000;
    const OVERLAP = 200;
    const tiles = [];
    for (let y = 0; y < canvas.height; y += TILE - OVERLAP) {
      for (let x = 0; x < canvas.width; x += TILE - OVERLAP) tiles.push({ x, y });
    }
    const modes = ['11', '3']; // sparse text, then automatic layout
    const passes = [];
    try {
      for (let m = 0; m < modes.length; m++) {
        await worker.setParameters({ tessedit_pageseg_mode: modes[m] });
        const words = [];
        for (let t = 0; t < tiles.length; t++) {
          onStatus(`Reading scanned drawing (OCR pass ${m + 1} of ${modes.length}, part ${t + 1} of ${tiles.length})…`);
          const { x, y } = tiles[t];
          const w = Math.min(TILE, canvas.width - x);
          const h = Math.min(TILE, canvas.height - y);
          const tile = document.createElement('canvas');
          tile.width = w;
          tile.height = h;
          tile.getContext('2d').drawImage(canvas, -x, -y);
          const { data } = await worker.recognize(tile);
          data.words.forEach((wd) => {
            // Each word belongs to the tile that holds its centre away from the overlap.
            const cx = (wd.bbox.x0 + wd.bbox.x1) / 2;
            const cy = (wd.bbox.y0 + wd.bbox.y1) / 2;
            if ((x > 0 && cx < OVERLAP / 2) || (y > 0 && cy < OVERLAP / 2)) return;
            if ((x + TILE < canvas.width && cx >= TILE - OVERLAP / 2) || (y + TILE < canvas.height && cy >= TILE - OVERLAP / 2)) return;
            words.push({
              text: wd.text,
              confidence: wd.confidence,
              bbox: { x0: (wd.bbox.x0 + x) / scale, x1: (wd.bbox.x1 + x) / scale, y0: (wd.bbox.y0 + y) / scale, y1: (wd.bbox.y1 + y) / scale },
            });
          });
        }
        passes.push(root.ThermalScan.drawing.fromOcrWords(words));
      }
    } finally {
      await worker.terminate();
    }
    return passes;
  }

  /** Returns [{ passes: [items], ocr, segments, warnings }] per page. */
  async function readPages(file, onStatus) {
    const { drawing, pdfgeom } = root.ThermalScan;
    if (file.type.startsWith('image/')) {
      const { canvas, scale } = await imageToCanvas(file);
      return [{ passes: await ocrPasses(inkOnly(canvas), scale, onStatus), ocr: true, segments: [] }];
    }
    if (!root.pdfjsLib) throw new Error('The PDF reader (pdf.js) did not load. Check your internet connection and reload.');
    const pdf = await root.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      onStatus(`Reading page ${i} of ${pdf.numPages}`);
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const items = drawing.fromPdfTextContent(await page.getTextContent(), viewport);
      let segments = [];
      const warnings = [];
      if (pdfgeom) {
        try {
          onStatus(`Reading walls and windows on page ${i}`);
          segments = await pdfgeom.extractSegments(pdf, page, root.pdfjsLib.OPS);
        } catch (e) {
          // Rooms can still be read from the text; say why walls and glass will be assumed.
          warnings.push(`page ${i}: could not read wall and window lines (${e.message})`);
        }
      }
      if (drawing.needsOcr(items)) {
        const scale = Math.min(6, 5000 / Math.max(viewport.width, viewport.height));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width;
        canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        pages.push({ passes: await ocrPasses(inkOnly(canvas), scale, onStatus), ocr: true, segments, warnings });
      } else {
        pages.push({ passes: [items], ocr: false, segments, warnings });
      }
    }
    return pages;
  }

  /**
   * Reads one drawing file. Returns review rows and, per page, a plan for
   * stacking floors (see fromPages in src/pipeline.js):
   * { rooms: [...], plans: [{ floor, points, rooms: [{ row, box, conditioned }] }], ocr, geometry, north, missingSizes }
   */
  async function readDrawing(file, onStatus = () => {}) {
    const pages = await readPages(file, onStatus);
    return root.ThermalScan.pipeline.fromPages(pages, file.name);
  }

  root.ThermalScan = Object.assign(root.ThermalScan || {}, { reader: { readDrawing, inkOnly } });
})(typeof globalThis !== 'undefined' ? globalThis : this);
