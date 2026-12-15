# ThermalScan

A free, open-source HVAC cooling load calculator for Indian buildings. The goal: upload an engineering drawing, get back an industry-standard, room-by-room cooling load report, without paying for Carrier HAP or Elite CHVAC.

Everything runs in the browser. There is no server, no account and no paid service.

## Use it

Live at **https://hbabaria.github.io/thermalscan/**. You can also open `index.html` in a browser (double-clicking the file works) or serve the folder with any static host.

1. **Upload** PDF floor plans or scanned images, one per floor. ThermalScan reads room names and sizes, for example `MASTER BEDROOM` with `25'-6" X 25'-9"`, `4200 X 3600` or `4.2 x 3.6 M`. It uses the PDF's text layer, or OCR (Tesseract.js) for scans. The floor comes from the file name, such as "Ground Floor" or "FF". You can also add rooms by hand.

   For CAD PDFs that keep their layers (wall, window, curtain wall and door layers, as AutoCAD exports them), ThermalScan also reads the geometry: each room's outline, which walls face outside and how much glass is on each. Plans of different floors are lined up through their walls and columns to tell what is above each room: an AC room, a non-AC space, or roof (top floor, terrace or double height).
2. **Check rooms** in the review table:
   - untick rooms that are not air-conditioned (toilets, decks and parking start unticked);
   - fix sizes and height (double-height spaces);
   - rooms read from the drawing geometry show "From drawing", with their glass area and outside walls; otherwise set which corner of the building the room is on and its glass as a percentage of the external walls;
   - check what is above each room ("Auto" uses the stacked plans when they could be lined up).

   Also set the project's city, wall construction, glass type and where north is on the drawing. ThermalScan looks for an "N" north arrow; if there is none, it assumes north is at the top of the sheet, so check it against the site plan.
3. **Calculate:** shows the total TR, a breakdown of where the heat comes from, and a room schedule.
4. **Report:** opens the printable room-by-room report (save it as PDF from the print dialog), or exports a CSV for Excel.

## The report

The report follows the Carrier E-20 / ISHRAE room heat load sheet that Indian MEP consultants use:

1. Building summary by floor and a room schedule (ERSH, ERLH, grand total, TR, recommended unit, supply CFM, ESHF).
2. One sheet per room: solar gain through glass, walls and roof by equivalent temperature difference (ETD), transmission through glass, partitions and floor, people, lighting, equipment, infiltration, safety factor, outside air split by the coil bypass factor, effective room sensible and latent heat, outside air heat, grand total heat, ESHF, dehumidified rise and supply CFM.
3. Design basis and a list of points to check (for example, rooms whose external walls were assumed).

## Calculation engine

`src/engine.js` holds the only copy of the calculation, shared by the page and the tests. `src/drawing.js` finds rooms in drawing text, `src/pdfgeom.js` pulls line segments and their CAD layers out of a PDF, `src/envelope.js` turns them into outside walls, glass and stacked floors, `src/pipeline.js` turns what was read into review rows and review rows into an engine project, `src/reader.js` does the reading in the browser (pdf.js or OCR), and `src/report.js` renders the report. All are plain JavaScript with no build step. [docs/feature-map.md](docs/feature-map.md) maps each step on the page to its code.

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

`test/calibration.test.js` runs the consultant E-20 sheet for an 18-room bungalow in Ahmedabad (`test/fixtures/reference-bungalow.json`, anonymised). Given the sheet's own entries, the engine reproduces every room's ERSH, ERLH, outside air heat, grand total and supply CFM within 0.1%, with two documented exceptions. `test/drawing.test.js` reads the three floor plans of the same house (text only, title block removed), and `test/envelope.test.js` their wall, window and door lines (geometry only).

From the three plans alone (no inputs typed in, heights set to the sheet's 14.5 ft), the 13 rooms that are on both the plans and the sheet come to 47.2 TR with north at the top of the sheet and 50.3 TR with north at the bottom, against 50.7 TR on the sheet. The sheet's room orientations do not follow one north on these plans, so a single figure cannot be matched; individual rooms differ by up to about 25%, mostly from glass orientation. The room-by-room tables are in `test/golden/drawings-only-north-up.md` and `test/golden/drawings-only-north-down.md`, and are checked by the tests.

Scanned plans: OCR keeps only dark ink (coloured services and grey furniture are dropped), reads the page in tiles, twice (sparse text and page layout), and puts right common misreads of room words. On a 300 dpi render of the first floor plan it finds 6 of 9 room sizes, against 1 before.

## Command line

The same path as the page, without a browser:

```
node bin/thermalscan.js run test/fixtures/plan-*-floor.items.json --height 14.5 --compare test/fixtures/reference-bungalow.json --out out/
```

It prints one line per room (area, glass, outside walls, ERSH, ERLH, TR and, with `--compare`, the consultant's TR) and writes `rows.json`, `project.json`, `report.html` and `summary.md`. PDF plans work too after `npm install` (pdf.js); scanned plans need the page's OCR. `--render` also saves the report as PDF and PNG with Playwright.

## Tests

```
npm test
```

Needs Node 18 or later; the tests need nothing installed. OCR in the browser loads Tesseract.js (Apache-2.0) from a CDN the first time a scan is read.

`test/golden/` keeps the full results of four cases: the consultant sheet's own entries (64.47 TR), the three plans read with north up and with north down, and two rooms entered by hand. Any change to their numbers fails the tests. When a change is meant to move them, run `npm run golden -- --update` and commit the new files: the `.md` diff shows the change room by room. `npm run golden -- --pdf out/` prints each case's report.

## Roadmap

- Read window sizes from door/window schedules where the drawing set has one, and sill/lintel heights from sections.
- Bundle pdf.js and the OCR engine so the tool works offline.
- Design hour selection (hourly ETD and solar tables) and block load with diversity.
- Calibrate against more consultant sheets.

## License

MIT. See `LICENSE`.
