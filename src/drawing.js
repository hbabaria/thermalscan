/*
 * ThermalScan drawing reader.
 *
 * Finds rooms in the text of an architectural floor plan: a room label such as
 * "MASTER BEDROOM" and the size written near it, such as 14'6" X 12'0",
 * 4420 X 3660 or 4.42 x 3.66 M. Works on positioned text items, which come
 * from a PDF's text layer (pdf.js) or from OCR of a scanned page
 * (Tesseract.js), so the same logic serves both.
 *
 * Everything it returns is a suggestion for the person to review: it never
 * knows which walls are external or where the windows are.
 *
 * Works in the browser (window.ThermalScan.drawing) and in Node via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ThermalScan = Object.assign(root.ThermalScan || {}, { drawing: api });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Room words, longest first so "MASTER BEDROOM" wins over "BEDROOM".
  // conditioned: whether the room is normally air-conditioned in Indian homes and offices.
  const ROOM_TYPES = [
    { re: /\bbalcony\b|\bsit[\s-]*out\b|\bverandah?\b|\bdeck\b|\bterrace\b|\bporch\b|\bparking\b|\bgarage\b|\bopen\s*to\s*sky\b|\byard\b|\bcourt\s*yard\b|\bcourtyard\b|\botl?s\b|\blawn\b|\bgarden\b/i, type: 'outdoor', conditioned: false },
    { re: /\bmaster\s*bed\s*-?\s*room\b|\bm\.?\s*bed\s*room\b|\bmbr\b/i, type: 'master_bedroom', conditioned: true },
    { re: /\bguest\s*bed\s*-?\s*room\b|\bguest\s*room\b/i, type: 'guest_room', conditioned: true },
    { re: /\b(?:kids?|child(?:ren)?'?s?)\s*(?:bed\s*)?room\b/i, type: 'bedroom', conditioned: true },
    { re: /\bbed\s*-?\s*room\b|\bbed\s*rm\b|\bbr\b/i, type: 'bedroom', conditioned: true },
    { re: /\bliving\s*(?:room|area|hall)?\b|\bdrawing\s*(?:room)?\b|\bformal\s*living\b/i, type: 'living', conditioned: true },
    { re: /\bfamily\s*(?:room|lounge|area)?\b|\blounge\b/i, type: 'lounge', conditioned: true },
    { re: /\bdining\s*(?:room|area|hall)?\b/i, type: 'dining', conditioned: true },
    { re: /\bhome\s*theat(?:re|er)\b|\btheat(?:re|er)\b|\bmedia\s*room\b/i, type: 'theatre', conditioned: true },
    { re: /\bstudy\b|\boffice\b|\bcabin\b|\bwork\s*station\b|\bworkspace\b/i, type: 'office', conditioned: true },
    { re: /\bconference\b|\bmeeting\s*room\b|\bboard\s*room\b/i, type: 'conference', conditioned: true },
    { re: /\bkitchen\b/i, type: 'kitchen', conditioned: true },
    { re: /\bgym\b|\bfitness\b/i, type: 'gym', conditioned: true },
    { re: /\bpuja\b|\bpooja\b|\bmandir\b|\bprayer\b/i, type: 'puja', conditioned: false },
    { re: /\bdress(?:ing)?\b|\bwardrobe\b|\bw\.?i\.?c\.?\b|\bwalk[\s-]*in\b/i, type: 'dressing', conditioned: true },
    { re: /\bhall\b|\blobby\b|\breception\b|\bfoyer\b/i, type: 'hall', conditioned: true },
    { re: /\btoilet\b|\bbath\s*(?:room)?\b|\bw\.?\s*c\.?\b|\bpowder\b|\blav(?:atory)?\b/i, type: 'toilet', conditioned: false },
    { re: /\bstore\b|\butility\b|\bwash\s*(?:area)?\b|\blaundry\b|\bpantry\b/i, type: 'service', conditioned: false },
    { re: /\bpassage\b|\bcorridor\b|\bstair(?:case|s)?\b|\blift\b|\bshaft\b|\bduct\b|\blanding\b/i, type: 'circulation', conditioned: false },
    { re: /\bservant\b|\bdriver\b|\bsecurity\b|\bguard\b/i, type: 'staff', conditioned: false },
  ];

  /** Occupants, equipment watts and glazing share per room type (the consultant sheet's values). */
  const ROOM_DEFAULTS = {
    master_bedroom: { occupants: 2, equipmentWatts: 100, windowToWallRatio: 0.2 },
    guest_room: { occupants: 2, equipmentWatts: 100, windowToWallRatio: 0.2 },
    bedroom: { occupants: 2, equipmentWatts: 100, windowToWallRatio: 0.2 },
    living: { occupantsPerSqft: 1 / 60, minOccupants: 6, equipmentWatts: 200, windowToWallRatio: 0.3 },
    lounge: { occupantsPerSqft: 1 / 60, minOccupants: 4, equipmentWatts: 250, windowToWallRatio: 0.25 },
    dining: { occupantsPerSqft: 1 / 50, minOccupants: 6, equipmentWatts: 200, windowToWallRatio: 0.25 },
    theatre: { occupantsPerSqft: 1 / 50, minOccupants: 6, equipmentWatts: 250, windowToWallRatio: 0 },
    office: { occupantsPerSqft: 1 / 100, minOccupants: 1, equipmentWatts: 150, windowToWallRatio: 0.2 },
    conference: { occupantsPerSqft: 1 / 25, minOccupants: 4, equipmentWatts: 300, windowToWallRatio: 0.2 },
    dressing: { occupants: 1, equipmentWatts: 50, windowToWallRatio: 0.1 },
    kitchen: { occupants: 3, equipmentWatts: 1000, windowToWallRatio: 0.15 },
    gym: { occupants: 4, equipmentWatts: 500, windowToWallRatio: 0.2 },
    hall: { occupantsPerSqft: 1 / 100, minOccupants: 2, equipmentWatts: 100, windowToWallRatio: 0.15 },
    default: { occupants: 2, equipmentWatts: 100, windowToWallRatio: 0.15 },
  };

  const FLOOR_PATTERNS = [
    [/\bbasement\b|\bcellar\b/i, 'basement'],
    [/\bstilt\b/i, 'ground'],
    [/\bground\s*(?:floor|flr|level)\b|\bg\.?\s*f\.?\s*plan\b|\bgf\s*plan\b/i, 'ground'],
    [/\bfirst\s*(?:floor|flr)\b|\b1st\s*(?:floor|flr)\b|\bf\.?\s*f\.?\s*plan\b/i, 'first'],
    [/\bsecond\s*(?:floor|flr)\b|\b2nd\s*(?:floor|flr)\b|\bs\.?\s*f\.?\s*plan\b/i, 'second'],
    [/\bthird\s*(?:floor|flr)\b|\b3rd\s*(?:floor|flr)\b/i, 'third'],
    [/\bfourth\s*(?:floor|flr)\b|\b4th\s*(?:floor|flr)\b/i, 'fourth'],
    [/\bterrace\s*(?:floor|plan)\b|\bpent\s*house\b|\broof\s*plan\b/i, 'terrace'],
  ];

  const FLOOR_ORDER = ['basement', 'ground', 'first', 'second', 'third', 'fourth', 'terrace'];

  // ---------------------------------------------------------------------------
  // Dimensions
  // ---------------------------------------------------------------------------

  // Normalise the many quote characters CAD exports use.
  function normaliseQuotes(s) {
    return s
      .replace(/[′’‘´`]/g, "'")
      .replace(/[″“”]/g, '"')
      .replace(/''/g, '"')
      .replace(/[\u00ad\u2010-\u2015\u2212]/g, '-');
  }

  const FT_IN = String.raw`(\d{1,3})\s*'\s*-?\s*(\d{1,2}(?:\.\d+)?)?\s*(?:"|in)?`;
  const FT_IN_RE = new RegExp(String.raw`${FT_IN}\s*[xX×*]\s*${FT_IN}`);
  const NUM_PAIR_RE = /(\d{1,5}(?:\.\d{1,3})?)\s*(mm|m|ft|feet)?\s*[xX×*]\s*(\d{1,5}(?:\.\d{1,3})?)\s*(mm|m|ft|feet)?\b/;

  /**
   * OCR often drops the foot mark or the X: 20-3" for 20'-3", or two sizes with
   * no X between them. Puts them back so the normal parser can read them.
   */
  function repairOcrSize(text) {
    let t = normaliseQuotes(text)
      .replace(/[\u201e,]{2}/g, '"')
      .replace(/(\d{1,3})\s*-\s*(\d{1,2})\s*["'](?!\d)/g, "$1'-$2\"")
      .replace(/(\d{1,3})\s*'\s*(\d{1,2})\s*'(?!\d)/g, "$1'-$2\"")
      // A dash read as "1": 23'19" is 23'-9" (inches never reach 12).
      .replace(/(\d{1,3})'-?1([2-9])"/g, "$1'-$2\"");
    t = t.replace(/(\d{1,3}'-?\d{1,2}")\s{0,3}(?![xX×*])(\d{1,3}'-?\d{1,2}")/g, '$1 X $2');
    return t;
  }


  // Words that make up room labels, for putting right OCR misreads such as
  // "Toi1et", "Bedr0om" or "Dre Sing".
  const LABEL_WORDS = [
    'MASTER', 'BEDROOM', 'GUEST', 'DAUGHTER', 'SON', 'KIDS', 'CHILDREN', 'PARENTS', 'LIVING', 'DRAWING',
    'FAMILY', 'LOUNGE', 'DINING', 'KITCHEN', 'HOME', 'THEATRE', 'THEATER', 'STUDY', 'OFFICE', 'CABIN',
    'CONFERENCE', 'MEETING', 'GYM', 'DRESSING', 'DRESS', 'WARDROBE', 'TOILET', 'BATH', 'POWDER', 'PASSAGE',
    'CORRIDOR', 'BALCONY', 'VERANDAH', 'TERRACE', 'PARKING', 'SERVANT', 'STORE', 'UTILITY', 'LAUNDRY',
    'PANTRY', 'LOBBY', 'RECEPTION', 'FOYER', 'STAIRCASE', 'COURT', 'YARD', 'AREA', 'ROOM', 'HALL', 'PUJA',
  ];

  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return d[a.length][b.length];
  }

  /** The room word an OCR token was meant to be, or null. */
  function nearestLabelWord(token) {
    const t = token.toUpperCase().replace(/0/g, 'O').replace(/[1|!]/g, 'I').replace(/5/g, 'S').replace(/[^A-Z]/g, '');
    if (t.length < 3) return null;
    const allowed = t.length <= 5 ? 1 : 2;
    let best = null;
    LABEL_WORDS.forEach((w) => {
      const dist = Math.min(editDistance(t, w), editDistance(t.replace(/I/g, 'L'), w), editDistance(t.replace(/RN/g, 'M'), w));
      if (dist <= allowed && Math.abs(w.length - t.length) <= allowed && (!best || dist < best.dist)) best = { w, dist };
    });
    return best ? best.w : null;
  }

  /**
   * Puts right OCR misreads in a room label: each word (or two neighbouring
   * pieces of one word) close to a known room word is replaced by it. Text
   * with sizes or with no near match is left alone.
   */
  function repairOcrLabel(text) {
    if (/\d['"]|\d\s*[xX×]\s*\d/.test(text)) return text;
    const tokens = String(text).split(/\s+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      // "+Toi1et" keeps its "+"; split it off first.
      const parts = tokens[i].match(/^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/);
      const [, pre, core, post] = parts;
      if (/^[A-Za-z][A-Za-z01|!5]*$/.test(core) && !/^[A-Z]?\d+$/.test(core)) {
        const joined = i + 1 < tokens.length && /^[A-Za-z]+$/.test(tokens[i + 1]) ? nearestLabelWord(core + tokens[i + 1]) : null;
        if (joined && !nearestLabelWord(core)) { out.push(pre + joined); i++; continue; }
        const w = nearestLabelWord(core);
        if (w) { out.push(pre + w + post); continue; }
      }
      // A word glued to a "+": "Dressing+1o" → try the tail on its own.
      const glued = tokens[i].match(/^(.+?)\+(.+)$/);
      if (glued) {
        const a = nearestLabelWord(glued[1]) || glued[1];
        const b = nearestLabelWord(glued[2]) || glued[2];
        out.push(`${a}+${b}`);
        continue;
      }
      out.push(tokens[i]);
    }
    return out.join(' ');
  }

  /**
   * Parses a size string. Returns { length, width, unit, raw } in feet, or null.
   * length is the larger side.
   */
  function parseSize(raw) {
    if (!raw) return null;
    const s = normaliseQuotes(String(raw));
    let a;
    let b;
    let unit;
    const fi = s.match(FT_IN_RE);
    if (fi) {
      if (Number(fi[2] || 0) >= 12 || Number(fi[4] || 0) >= 12) return null;
      a = Number(fi[1]) + Number(fi[2] || 0) / 12;
      b = Number(fi[3]) + Number(fi[4] || 0) / 12;
      unit = 'ft-in';
    } else {
      const m = s.match(NUM_PAIR_RE);
      if (!m) return null;
      // A third dimension ("2.0 X 1.5 X 1.2") is equipment or a tank, not a room.
      if (/^\s*[xX×*]\s*\d/.test(s.slice(m.index + m[0].length))) return null;
      const x = Number(m[1]);
      const y = Number(m[3]);
      const u = (m[2] || m[4] || '').toLowerCase();
      if (u === 'mm' || (!u && x >= 1000 && y >= 1000)) {
        a = x / 304.8; b = y / 304.8; unit = 'mm';
      } else if (u === 'm' || (!u && /\./.test(m[1] + m[3]) && x < 15 && y < 15)) {
        // Decimal pairs under 15 with no unit ("3.6 X 4.2") are metres on Indian drawings.
        a = x * 3.2808; b = y * 3.2808; unit = 'm';
      } else if (!u && x >= 100 && y >= 100 && x < 1000 && y < 1000) {
        // Centimetres are rare on plans; treat 3-digit pairs as cm.
        a = x / 30.48; b = y / 30.48; unit = 'cm';
      } else {
        a = x; b = y; unit = 'ft';
      }
    }
    if (!(a > 0 && b > 0)) return null;
    // Reject sizes that cannot be a room: under 3 ft or over 150 ft a side.
    if (Math.min(a, b) < 3 || Math.max(a, b) > 150) return null;
    return {
      length: +Math.max(a, b).toFixed(2),
      width: +Math.min(a, b).toFixed(2),
      unit,
      raw: (fi ? fi[0] : s.match(NUM_PAIR_RE)[0]).trim(),
    };
  }

  // ---------------------------------------------------------------------------
  // Text items
  // ---------------------------------------------------------------------------

  /**
   * Turns pdf.js getTextContent() items into { str, x, y, w, h } in page units
   * with y measured downward from the top of the page.
   */
  function fromPdfTextContent(textContent, viewport) {
    const pageHeight = viewport ? viewport.height : 0;
    return textContent.items
      .filter((it) => it.str && it.str.trim())
      .map((it) => {
        const [, , , d, e, f] = it.transform;
        const h = it.height || Math.abs(d) || 8;
        return { str: it.str, x: e, y: pageHeight ? pageHeight - f : -f, w: it.width || it.str.length * h * 0.5, h };
      });
  }

  /** Turns Tesseract.js words into the same item shape. */
  function fromOcrWords(words) {
    return (words || [])
      .filter((w) => w.text && w.text.trim() && (w.confidence == null || w.confidence > 30))
      .map((w) => ({ str: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 }));
  }

  /** Splits plain text into items one line apart, for text with no positions. */
  function fromPlainText(text) {
    return String(text || '').split(/\r?\n/).map((line, i) => ({ str: line, x: 0, y: i * 10, w: line.length * 5, h: 8 })).filter((it) => it.str.trim());
  }

  /** Joins items that sit on the same baseline and touch, so "MASTER" + "BEDROOM" become one. */
  function mergeLines(items) {
    const sorted = items.slice().sort((p, q) => (Math.abs(p.y - q.y) < Math.max(p.h, q.h) * 0.5 ? p.x - q.x : p.y - q.y));
    const out = [];
    sorted.forEach((it) => {
      const last = out[out.length - 1];
      if (last && Math.abs(last.y - it.y) < Math.max(last.h, it.h) * 0.5 && it.x - (last.x + last.w) < Math.max(last.h, it.h) * 1.5) {
        last.str = `${last.str} ${it.str}`.replace(/\s+/g, ' ');
        last.w = it.x + it.w - last.x;
        last.h = Math.max(last.h, it.h);
      } else {
        out.push(Object.assign({}, it));
      }
    });
    return out;
  }

  /** Text that names a room rather than a note, a dimension callout or furniture. */
  function looksLikeLabel(text) {
    const words = text.trim().split(/\s+/);
    if (words.length > 5) return false;
    if (/\bwide\b|\bdouble\s*height\b|\babove\b|\bbelow\b/i.test(text)) return false;
    const upper = (text.match(/[A-Z]/g) || []).length;
    const lower = (text.match(/[a-z]/g) || []).length;
    return upper >= lower; // CAD room labels are upper case; notes and furniture tags are not
  }

  function classify(label) {
    for (const t of ROOM_TYPES) if (t.re.test(label)) return t;
    return null;
  }

  function cleanLabel(s) {
    return s.replace(/\s+/g, ' ').replace(/[^\w\s&'/().+-]/g, '').trim();
  }

  function titleCase(s) {
    return s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\bWc\b/, 'WC');
  }

  function detectFloor(text) {
    for (const [re, floor] of FLOOR_PATTERNS) if (re.test(text)) return floor;
    return null;
  }

  /** Floor from a file name like "GF_plan.pdf" or "first-floor.pdf". */
  function detectFloorFromName(name) {
    const n = String(name || '').toLowerCase().replace(/[_\-.]+/g, ' ');
    if (/\bbasement\b|\bb\s?f\b/.test(n)) return 'basement';
    if (/\bground\b|\bgf\b|\bg\s?f\b|\bstilt\b/.test(n)) return 'ground';
    if (/\bfirst\b|\b1st\b|\bff\b/.test(n)) return 'first';
    if (/\bsecond\b|\b2nd\b|\bsf\b/.test(n)) return 'second';
    if (/\bthird\b|\b3rd\b/.test(n)) return 'third';
    if (/\bfourth\b|\b4th\b/.test(n)) return 'fourth';
    if (/\bterrace\b|\bpenthouse\b|\broof\b/.test(n)) return 'terrace';
    return null;
  }


  /**
   * Joins room lists from several reads of the same page (OCR passes): a room
   * is added unless one already found sits close by or has the same name and size.
   */
  function mergeRoomLists(lists, distance) {
    const out = [];
    lists.forEach((rooms) => rooms.forEach((r) => {
      const dup = out.some((a) => (a.position && r.position && Math.hypot(a.position.x - r.position.x, a.position.y - r.position.y) < distance)
        || (a.length === r.length && a.width === r.width));
      if (!dup) out.push(r);
    }));
    return out;
  }

  function defaultsFor(type, area) {
    const d = ROOM_DEFAULTS[type] || ROOM_DEFAULTS.default;
    const occupants = d.occupantsPerSqft ? Math.max(d.minOccupants, Math.round(area * d.occupantsPerSqft)) : d.occupants;
    return { occupants, equipmentWatts: d.equipmentWatts, windowToWallRatio: d.windowToWallRatio };
  }

  /**
   * Finds rooms in positioned text items.
   * @returns {{ rooms: Array, floor: string|null, unmatchedLabels: string[], unmatchedSizes: string[] }}
   */
  function extractRooms(rawItems, options = {}) {
    let items = mergeLines(rawItems);
    if (options.ocr) items = items.map((it) => Object.assign({}, it, { str: repairOcrLabel(repairOcrSize(it.str)) }));
    const labels = [];
    const sizes = [];

    items.forEach((it, idx) => {
      const text = normaliseQuotes(it.str);
      const size = parseSize(text);
      const t = looksLikeLabel(size ? text.replace(size.raw, '') : text) ? classify(text) : null;
      if (t) {
        // Label and size on the same line: "BEDROOM 12'0" X 14'0"".
        const name = cleanLabel(size ? text.replace(size.raw, '') : text);
        labels.push({ idx, item: it, name: titleCase(name) || t.type, type: t, inlineSize: size });
      } else if (size) {
        sizes.push({ idx, item: it, size, used: false });
      }
    });

    // Pair each label with the nearest unused size, preferring sizes just below it.
    const rooms = [];
    const unmatchedLabels = [];
    const pairs = [];
    labels.forEach((label, li) => {
      if (label.inlineSize) return;
      sizes.forEach((sz, si) => {
        const dx = (sz.item.x + sz.item.w / 2) - (label.item.x + label.item.w / 2);
        const dy = sz.item.y - label.item.y;
        const scale = Math.max(label.item.h, 1);
        // Below and close counts most; above is allowed but penalised.
        const dist = Math.hypot(dx / scale, (dy >= 0 ? dy : -dy * 2) / scale);
        if (dist < 12) pairs.push({ li, si, dist });
      });
    });
    pairs.sort((p, q) => p.dist - q.dist);
    const labelSize = new Map();
    pairs.forEach(({ li, si }) => {
      if (labelSize.has(li) || sizes[si].used) return;
      labelSize.set(li, sizes[si].size);
      sizes[si].used = true;
    });

    labels.forEach((label, li) => {
      const size = label.inlineSize || labelSize.get(li);
      if (!size) {
        unmatchedLabels.push(label.name);
        return;
      }
      const area = size.length * size.width;
      rooms.push(Object.assign({
        name: label.name,
        type: label.type.type,
        conditioned: label.type.conditioned,
        length: size.length,
        width: size.width,
        area: +area.toFixed(1),
        sizeText: size.raw,
        sizeUnit: size.unit,
        position: { x: label.item.x + label.item.w / 2, y: label.item.y + label.item.h / 2 },
      }, defaultsFor(label.type.type, area)));
    });

    // Number duplicate names: "Bedroom", "Bedroom 2".
    const seen = {};
    rooms.forEach((r) => {
      const key = r.name.toLowerCase();
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] > 1) r.name = `${r.name} ${seen[key]}`;
    });

    const allText = items.map((i) => i.str).join(' ');
    return {
      rooms,
      floor: detectFloor(allText),
      unmatchedLabels,
      unmatchedSizes: sizes.filter((s) => !s.used).map((s) => s.size.raw),
    };
  }

  /** True when a page has too little text to read and should go to OCR. */
  function needsOcr(items) {
    const chars = items.reduce((n, it) => n + it.str.replace(/\s/g, '').length, 0);
    return chars < 40;
  }

  return {
    ROOM_TYPES, ROOM_DEFAULTS, FLOOR_ORDER,
    parseSize, repairOcrSize, repairOcrLabel, mergeRoomLists, fromPdfTextContent, fromOcrWords, fromPlainText, mergeLines,
    extractRooms, looksLikeLabel, detectFloor, detectFloorFromName, defaultsFor, needsOcr, classify,
  };
});
