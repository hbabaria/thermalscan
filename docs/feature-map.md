# Feature map

Where each step a person takes on the page lives in the code, and how to reach it without a browser.

| Step on the page | Code | Without a browser |
| --- | --- | --- |
| Upload a plan, read rooms and sizes | `src/reader.js` (pdf.js, OCR) → `src/drawing.js` | `node bin/thermalscan.js run <plan.pdf or .items.json>` (no OCR) |
| Outside walls, glass, north arrow | `src/pdfgeom.js`, `src/envelope.js` | same; `--north up\|right\|down\|left\|upright…` |
| Review table rows | `fromPages()` in `src/pipeline.js` | `--out <dir>` writes `rows.json` |
| What is above each room | `stackFloors()` in `src/pipeline.js` | in `rows.json` as `aboveAuto` |
| Calculate | `buildProject()` in `src/pipeline.js` → `src/engine.js` | `project.json`; table on stdout |
| Report | `src/report.js` | `report.html`; `--render` adds `report.pdf` and `report.png` |
| Compare with a consultant sheet | `src/summary.js` | `--compare test/fixtures/reference-bungalow.json` |

## Evidence for a change

- Any change to a number: `npm test` fails on the golden cases in `test/golden/`. Run `npm run golden -- --update` and commit the `.md` diff; it is the room-by-room before and after.
- A new drawing: add its `.items.json` and `.segments.json` (no client names or title block) and a case in `test/golden/cases.js`.
- Report layout: `npm run golden -- --pdf out/` prints every case's report.
