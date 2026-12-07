# ThermalScan

A free, open-source HVAC cooling load calculator for Indian buildings. The goal: upload an engineering drawing, get back an industry-standard, room-by-room cooling load report, without paying for Carrier HAP or Elite CHVAC.

Everything runs in the browser. There is no server, no account and no paid service.

## Use it

Open `heat-load-calculator.html` in a browser (double-clicking the file works), or serve the folder with any static host such as GitHub Pages.

- **Single room:** fill in the form and press *Calculate Heat Load*. *Add Another Room* builds up a project.
- **From drawings:** drop PDF floor plans (one per floor). Rooms found in the PDF text are calculated automatically. Drawing reading is basic for now; see the roadmap.
- **Report:** *Cooling Load Report (E-20 sheet)* opens a printable report. Use the browser's print dialog to save it as PDF.

`index.html` is a design mock-up for the next UI and does not calculate anything yet.

## The report

The report follows the Carrier E-20 / ISHRAE room heat load sheet that Indian MEP consultants use:

1. Building summary by floor and a room schedule (ERSH, ERLH, grand total, TR, recommended unit, supply CFM, ESHF).
2. One sheet per room: solar gain through glass, walls and roof by equivalent temperature difference (ETD), transmission through glass, partitions and floor, people, lighting, equipment, infiltration, safety factor, outside air split by the coil bypass factor, effective room sensible and latent heat, outside air heat, grand total heat, ESHF, dehumidified rise and supply CFM.
3. Design basis and a list of points to check (for example, rooms whose external walls were assumed).

## Calculation engine

`src/engine.js` holds the only copy of the calculation, shared by the page and the tests. `src/report.js` renders the report. Both are plain JavaScript with no dependencies.

Main assumptions, all adjustable through `settings`:

| Item | Default |
|---|---|
| Inside design | 75 °F DB, 55% RH |
| Design hour | Late afternoon peak (about 4 PM, May, ~23° N) |
| Glass solar gain factor | N 23, NE/E/SE/S 12, SW 85, W 163, NW 138 BTU/hr·ft² |
| Glass shading factor | 0.25 with blinds or curtains, 0.52 bare, 0.35 low-E |
| Wall / roof ETD | Values for Ahmedabad (ΔT 36.2 °F), shifted by the change in ΔT for other cities |
| U-values | brick wall 0.41, glass 0.86, partition 0.41, RCC slab or roof 0.40, insulated roof 0.088 |
| Adjacent unconditioned spaces | ΔT − 5 °F |
| People | 285 sensible + 165 latent BTU/hr |
| Lighting | 1 W/ft² × 1.25 |
| Outside air / infiltration | 7.5 CFM per person / 0.2 air changes per hour |
| Bypass factor / ADP | 0.1 / 55 °F |
| Safety factor | 5% on room sensible, room latent and outside air heat |

Climate data covers 27 Indian cities (`CLIMATE` in `src/engine.js`).

When the drawing does not say which walls are external, the engine assumes a corner room with the long wall facing west and the short wall facing south, and marks the room in the report so it can be checked.

## Tests

```
npm test
```

Needs Node 18 or later; there is nothing to install.

## Roadmap

- Read rooms, dimensions, external walls, windows and north arrow from PDF and image drawings, with a review step before calculating.
- Per-room editing of walls, windows and spaces above and below in the UI.
- Design hour selection (hourly ETD and solar tables) and block load with diversity.
- Calibrate against more consultant sheets.

## License

MIT. See `LICENSE`.
