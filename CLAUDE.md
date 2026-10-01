# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Montreal transit map — a React + TypeScript + Vite app that visualizes STM bus and metro routes on a Leaflet map. Deployed to GitHub Pages. No backend; all geospatial calculations are client-side.

## Commands

```bash
npm run dev              # Dev server at http://localhost:5173
npm run build            # TypeScript check + Vite build → dist/
npm run lint             # ESLint (flat config)
npm run preview          # Preview production build
npm run process-gtfs     # Download STM GTFS zip, process → public/routes-data.json
```

No test suite exists yet.

## Features

**Two modes (switch at the top of the panel):**
- **Plan a trip** (default) — start point + destination, routes that pass near both, shortest walk first. Each result shows the stop to board and the stop to exit.
- **Browse routes** — Metro/Bus/Train tabs, search by number, street or direction, checklist of routes on the map. Links back to Plan.

**Setting a place (start point or destination):**
- Tap a field for one menu: **Use my location**, **Choose on map**, and Photon (Komoot) search suggestions (300ms debounce, bounded to the city bbox, from 3 characters).
- My location fills the start point first, then the destination; failures explain the cause (denied, unavailable, timeout, unsupported) and offer Choose on map / Search instead.
- Choose on map: desktop shows a banner with Cancel/Esc and a ghost pin under the cursor, click to set; mobile shows a fixed centre pin with a live address and a confirm button. Placed markers are draggable.
- The map's locate button moves the map and offers "Use as start / Use as destination".
- Swap button; clear button per field.

**Results:**
- "Longest walk I accept": 100/200/400/600 m presets with approximate minutes (80 m/min), optionally set separately per end.
- Direct routes only (no transfers). Bus entries are one direction, so a direction that would carry you away from the destination is dropped; metro/train entries cover both directions and are flagged "Towards …".
- Few results: hint to widen the walk ("N more routes if you walk up to X m"). No results: explains that transfers are not planned and suggests widening the walk or seeing routes near either end.
- Click a result (or a line on the map) for the route view: stops from board to exit, other routes dimmed, map zooms to the part of the route you would ride.
- Only one place set: results are labelled "Routes near …".

**Map display:**
- Leaflet map with OpenStreetMap tiles, centered on Montreal (45.5017, -73.5673)
- Two-layer polylines (outline + fill); route colors are stable per route (hash of agency + number, collisions move to the next free palette slot); metro lines keep official colors
- Direction arrows sampled every 500m along route paths
- Route tooltips on hover (number + direction)
- Stop markers with tooltips; nearest board/exit markers
- Origin (blue) and destination (red) markers with semi-transparent walk-radius circles

**Panel & layout:**
- Floating panel with Figma UI3 aesthetic (backdrop blur, rounded corners, layered shadows), minimizes to a badge showing the route count
- Responsive: fixed left panel on desktop (≥768px), bottom floating sheet on mobile (<768px, max 72dvh); on mobile the inputs collapse to a summary after a trip is set (Edit to change)
- Minimum text size 13px; light/dark via `prefers-color-scheme`

## Architecture

**Data pipeline:** `scripts/process-gtfs.ts` downloads GTFS data from STM and other agencies, parses CSV files, simplifies polylines (Douglas-Peucker), and writes `public/routes-data-*.json`. These files are gitignored and regenerated during CI deploy. Metro and train are one entry per line covering both directions (stops listed in one direction); bus entries are one per direction.

**App state:** All state lives in `App.tsx` — mode, origin/destination, walk radii, focused route, browse selection, pin/locate state. Props are drilled to child components; no state management library. Route results are derived (`useMemo`), not stored.

**Data flow:**
1. App loads `routes-data-<city>.json` on mount
2. User sets places (search, My location, Choose on map)
3. `planning.ts` computes each route's distance to each place once, then filters by walk radius, picks board/exit stops, estimates walk time and sorts
4. Results render in `PlanPanel`; the same routes render on the Leaflet map

**Key modules:**
- `planning.ts` — route distances, `planMatches` (board/exit stops, direction handling), `suggestWiden`, walk-time helpers
- `geometry.ts` — haversine distance, point-to-segment/polyline distance, bearing, arrow sampling
- `geocoding.ts` — Photon Komoot API (search + reverse), bounded to the city bbox
- `geolocation.ts` — one-shot device position with typed failure reasons
- `routeColors.ts` — stable route colors, readable badge text color
- `mapVisualLayout.ts` — pan/fit the map into the area not covered by the panel
- `types.ts` — RouteData, StopData, NearestStop, GeocodingResult, SelectedLocation, LocateState
- `components/PlanPanel.tsx` — Plan mode: summary/inputs, walk distance, results, empty state, route view
- `components/LocationForm.tsx`, `LocationField.tsx` — fields, menu, swap, quick buttons, locate/pick states
- `components/BrowsePanel.tsx` — Browse mode
- `components/MapView.tsx` — Leaflet map, polylines, markers, picking overlays, fit-to-bounds
- `components/MapCenterPin.tsx` — mobile centre-pin picker; `LocateCard.tsx` — "Use as start/destination" after the map locate button

**Styling:** CSS custom properties in `index.css` and the top of `App.css`, light/dark mode via `prefers-color-scheme`. Figtree font with system-ui fallbacks. BEM-like class names in `App.css`. Responsive breakpoint at 767px.

## CI/CD

Two GitHub Actions workflows:
- `deploy.yml` — on push to main: runs `process-gtfs`, builds, deploys to GitHub Pages
- `refresh-gtfs.yml` — manual trigger: regenerates GTFS data and auto-commits if changed

Vite base path is `/mtl-bus-map/` for GitHub Pages.
