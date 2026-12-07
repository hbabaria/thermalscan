# ThermalScan

A free, open-source HVAC cooling load calculator for Indian buildings. The goal: upload an engineering drawing, get back an industry-standard, room-by-room cooling load report, without paying for Carrier HAP or Elite CHVAC.

Everything runs in the browser. There is no server, no account and no paid service.

## Use it

Live at **https://hbabaria.github.io/thermalscan/**. You can also open `index.html` in a browser (double-clicking the file works) or serve the folder with any static host.

1. **Upload** PDF floor plans or scanned images, one per floor. ThermalScan reads room names and sizes, for example `MASTER BEDROOM` with `25'-6" X 25'-9"`, `4200 X 3600` or `4.2 x 3.6 M`. It uses the PDF's text layer, or OCR (Tesseract.js) for scans. The floor comes from the file name, such as "Ground Floor" or "FF". You can also add rooms by hand.
2. **Check rooms** in the review table:
   - untick rooms that are not air-conditioned (toilets, decks and parking start unticked);
   - fix sizes and height (double-height spaces);
   - set which corner of the building each room is on, its glass as a percentage of the external walls, and what is above it.

   Also set the project's city, wall construction and glass type.
3. **Calculate:** shows the total TR, a breakdown of where the heat comes from, and a room schedule.
4. **Report:** opens the printable room-by-room report (save it as PDF from the print dialog), or exports a CSV for Excel.

## The report

The report follows the Carrier E-20 / ISHRAE room heat load sheet that Indian MEP consultants use:

1. Building summary by floor and a room schedule (ERSH, ERLH, grand total, TR, recommended unit, supply CFM, ESHF).
2. One sheet per room: solar gain through glass, walls and roof by equivalent temperature difference (ETD), transmission through glass, partitions and floor, people, lighting, equipment, infiltration, safety factor, outside air split by the coil bypass factor, effective room sensible and latent heat, outside air heat, grand total heat, ESHF, dehumidified rise and supply CFM.
3. Design basis and a list of points to check (for example, rooms whose external walls were assumed).

## Calculation engine

`src/engine.js` holds the only copy of the calculation, shared by the page and the tests. `src/drawing.js` finds rooms in drawing text, `src/reader.js` gets that text in the browser (pdf.js or OCR), and `src/report.js` renders the report. All are plain JavaScript with no build step.

Main assumptions, all adjustable through `settings`:

| Item | Default |
|---|---|
| Outside design (Ahmedabad) | 113 °F DB, moisture difference 18.36 gr/lb |
| Inside design | 75 °F DB, 55% RH |
| Design hour | Late afternoon peak (about 4 PM, May, ~23° N) |
| Glass solar gain factor | N 23, NE/E/SE/S 12, SW 85, W 163, NW 138 BTU/hr·ft² |
| Glass shading factor | 0.25 with blinds or curtains, 0.52 bare, 0.35 low-E |
| Wall / roof ETD | Values for Ahmedabad (ΔT 38 °F), shifted by the change in ΔT for other cities |
| U-values | brick wall 0.41, glass 0.86, partition 0.41, RCC slab or roof 0.40, insulated roof 0.088 |
| Adjacent unconditioned spaces, slab on ground | ΔT − 5 °F |
| People | 285 sensible + 165 latent BTU/hr |
| Lighting | 1 W/ft² × 1.25 |
| Outside air / infiltration | 7.5 CFM per person + 0.06 CFM/ft² / 0.2 air changes per hour |
| Bypass factor / ADP | 0.1 / 52 °F |
| Kitchen cooking equipment | 95% sensible, 5% latent |
| Safety factor | 5% on room sensible, room latent and outside air heat (each can be set separately) |

Climate data covers 27 Indian cities (`CLIMATE` in `src/engine.js`).

Rooms can be given in two ways. You can describe them (walls with orientation, windows, what is above and below), or give E-20 sheet entries directly (`components`: glass, wall, roof, partition, ceiling and floor areas, and air quantities), as a consultant enters them.

When walls are not given, the engine assumes a corner room. The long wall faces west and the short wall faces south, and the other walls are against non-AC space. The report flags the room so it can be checked.

## Calibration

`test/calibration.test.js` runs the consultant E-20 sheet for an 18-room bungalow in Ahmedabad (`test/fixtures/reference-bungalow.json`, anonymised). Given the sheet's own entries, the engine reproduces every room's ERSH, ERLH, outside air heat, grand total and supply CFM within 0.1%, with two documented exceptions. `test/drawing.test.js` reads the three floor plans of the same house (text only, title block removed).

## Tests

```
npm test
```

Needs Node 18 or later; there is nothing to install. OCR in the browser loads Tesseract.js (Apache-2.0) from a CDN the first time a scan is read.

## Roadmap

- Read external walls, windows, north arrow and door/window schedules from the drawing geometry, so fewer inputs need review.
- Bundle pdf.js and the OCR engine so the tool works offline.
- Design hour selection (hourly ETD and solar tables) and block load with diversity.
- Calibrate against more consultant sheets.

## License

MIT. See `LICENSE`.
