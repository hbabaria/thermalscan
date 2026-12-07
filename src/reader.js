/*
 * ThermalScan drawing reader for the browser: gets positioned text from a PDF
 * (pdf.js) or, for scanned pages and images, from OCR (Tesseract.js, loaded
 * only when needed), and turns it into rooms with src/drawing.js.
 *
 * Needs window.pdfjsLib and window.ThermalScan.drawing.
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

  async function ocrItems(source, onStatus) {
    const Tesseract = await loadTesseract();
    onStatus('Reading scanned drawing (OCR)… this can take a minute');
    const { data } = await Tesseract.recognize(source, 'eng', {
      logger: (m) => { if (m.status === 'recognizing text') onStatus(`OCR ${Math.round(m.progress * 100)}%`); },
    });
    return root.ThermalScan.drawing.fromOcrWords(data.words);
  }

  /** Returns [{ items, ocr }] per page. */
  async function readPages(file, onStatus) {
    const drawing = root.ThermalScan.drawing;
    if (file.type.startsWith('image/')) {
      return [{ items: await ocrItems(file, onStatus), ocr: true }];
    }
    if (!root.pdfjsLib) throw new Error('The PDF reader (pdf.js) did not load. Check your internet connection and reload.');
    const pdf = await root.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      onStatus(`Reading page ${i} of ${pdf.numPages}`);
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      let items = drawing.fromPdfTextContent(await page.getTextContent(), viewport);
      let ocr = false;
      if (drawing.needsOcr(items)) {
        const scale = Math.min(3, 4000 / Math.max(viewport.width, viewport.height));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width;
        canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        items = await ocrItems(canvas, onStatus);
        ocr = true;
      }
      pages.push({ items, ocr });
    }
    return pages;
  }

  /**
   * Reads one drawing file and returns review rows:
   * { rooms: [...], ocr, missingSizes: [label] }
   */
  async function readDrawing(file, onStatus = () => {}) {
    const drawing = root.ThermalScan.drawing;
    const pages = await readPages(file, onStatus);
    const rooms = [];
    const missingSizes = [];
    let ocr = false;
    pages.forEach((p) => {
      const result = drawing.extractRooms(p.items, { ocr: p.ocr });
      const floor = drawing.detectFloorFromName(file.name) || result.floor || 'ground';
      ocr = ocr || p.ocr;
      result.unmatchedLabels.forEach((l) => { if (drawing.classify(l)?.conditioned) missingSizes.push(l); });
      result.rooms.forEach((r) => rooms.push({
        include: r.conditioned,
        name: r.name,
        type: r.type,
        floor,
        length: r.length,
        width: r.width,
        height: 12,
        occupants: r.occupants,
        equipmentWatts: r.equipmentWatts,
        facing: 'west',
        windowToWallRatio: r.windowToWallRatio,
        above: 'auto',
        sizeText: r.sizeText,
      }));
    });
    return { rooms, ocr, missingSizes };
  }

  root.ThermalScan = Object.assign(root.ThermalScan || {}, { reader: { readDrawing } });
})(typeof globalThis !== 'undefined' ? globalThis : this);
