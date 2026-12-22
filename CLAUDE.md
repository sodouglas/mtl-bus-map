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
npm run process-live     # Download TTC and STM schedules → public/live/{ttc,stm}/ (needed by the homepage)
npm test                 # node:test via tsx: motion maths and the live poller
```

## Pages

- `/` (`index.html`, `src/live/`) — the live map, the homepage.
- `/map` (`map.html`, `src/main.tsx`, `src/App.tsx`) — the route map, which was the homepage before. The live map's city panel links to it.
- `/live` (`live.html`) — only a redirect to `/` that keeps the hash, so links shared before the swap still work. Don't delete it.

## Live page (`/`, `src/live/`)

The homepage: live 3D TTC vehicles, live STM buses, and the STM metro run from its timetable (MapLibre base map + a Three.js custom layer). In dev, `vite.config.ts` serves `/api/ttc/*` and `/api/stm/*` with the same poller the Worker uses. Behind a proxy, start Vite with `NODE_USE_ENV_PROXY=1`.

- `scripts/process-live.ts` — static schedules. Surface routes must use TTC's "Surface Routes and Schedules for BusTime" file: the live feed's trip IDs match it and almost nothing in the file `process-gtfs` uses. Rapid transit comes from "Merged GTFS" and its IDs are prefixed `S`.
- If an agency's site refuses the download, `process-live` retries, then reuses the files the Worker already serves. STM refuses Cloudflare's builders now and then. Pull request previews are configured under `[previews]` in `wrangler.toml`.
- `build-live` also runs `process-gtfs`, because the Worker serves the route map (`/map`) too. If STM or TTC fails there, it reuses the published file; other agencies (RTL, STL, exo) are skipped.
- `shared/poller.ts` — the only code that calls TTC or STM. One instance per agency serves everyone; feeds refresh about every 30 s upstream, so never poll faster, and never call an agency from the browser. STM has a daily request limit too.
- STM needs `STM_API_KEY`: a secret on the `routely-live` Worker, or an environment variable in dev. Never commit it. Previews keep their own secrets, so they don't have it. Without it `/api/stm/*` answers 501 and the page says live buses aren't available.
- `workers/live/` — Cloudflare Worker + one Durable Object per agency around the poller. The page finds it through `VITE_LIVE_API` at build time.
- `src/live/motion.ts` — position along a route, lateness, gaps. Pure and tested.
- `src/live/scene.ts` / `vehicles3d.ts` — map, camera, and 3D drawing. `panels.tsx` (left panel), `Dock.tsx` (bottom bar) — UI. Views live in the URL hash (`view.ts`).
- `src/live/models/` — the real vehicles, built in code from photos and published sizes: `subway.ts` (Toronto Rocket, T-1), `metro.ts` (Azur, MR-73), `trams.ts`, `buses.ts`, on top of `builder.ts`. `index.ts` says which piece goes where in a train; `models` in `cities.ts` says which vehicle runs on each line. Zoomed out, vehicles are plain tubes in their colour; they turn into the models between the widths in `REAL` (`scene.ts`). Where colour means something (early or late, or not the vehicle you follow), they stay plain.
- `src/live/trail.ts` — Back. Each history entry remembers how its view looked (map position, following, scroll). Links use `go`; changes within a view (direction, stop on a trip) use `swap`, which adds no Back step. Returning to the city must never re-centre the map. `close` (the ×, Escape, the city's name) skips every step back to the city panel; each entry knows how many that is (`home`). On a shared link there is none, so it opens the city panel as a new step. Leaving a close-up uses `Scene.rise`, which climbs before it crosses the map.
- `src/live/stations.ts` — merges a station's platforms into one `Place`. Trips use platform ids, so match through `platforms`, never the place's own id. `arrivals.ts` lists what is coming to a place. `badges.ts` draws the line badges in map labels.
- Map labels: one per place. A street stop whose name mentions a station close by is that station's `part`: it shows as a dot, and the station's label lists its routes until zoom 17.4. The chosen stop (`pin`) is a map layer, not a DOM marker, so other labels move out of its way. Pointing at a stop fades its label and shows a card with arrivals (`showCard` in `scene.ts`), on the side that hides the least. The card waits up to 0.6 s for the times so that it appears once, complete, and it never changes side while it is open unless it no longer fits.
- Font: Geist, bundled from `@fontsource/geist` (both pages use it). The live map's labels use the same files through `font-faces` in `mapStyle.ts`, which has no `glyphs` address, so a `text-font` must be `Geist Regular` or `Geist Bold`.
- Look: after Vercel's Geist (<https://vercel.com/design.md>), dark or light. Flat neutral greys, 1px lines instead of shadows, 6px corners on controls and 8px on panels, and the line's colour as the only accent (`live.css` tokens). Rows and their lines run edge to edge in the panel. Row and button heights come from `--row` and `--control`, which grow to 44px for touch. Rapid transit is drawn as a dark track bed with a thin coloured core.
- Theme: `theme.ts` follows the device until the rider presses the button in the top bar, then remembers it. `index.html` sets `data-theme` before the first paint. A new colour needs a value for both themes: `live.css` for the panels, `COLORS` in `mapStyle.ts` and `LAYERS` in `scene.ts` for the map. `Scene.setTheme` recolours the map in place. The route map (`/map`) only follows the device.
- Map credits: always folded into the "i" until pressed, at the owner's request. OpenStreetMap wants its credit seen at least once, so the intro carries it (`note` in `LiveApp.tsx`). Keep both.
- `src/live/details.ts` — facts about one vehicle (progress, arrival at the end, neighbours). Pure and tested. Train lengths per line are in `cities.ts`.
- `/alerts` — TTC service alerts through the same poller. It is an extra: if it fails, the page must not say the live feed is down.
- The panel folds to a small card; elements with the class `keep` stay visible. `Scene.covers` measures the panels so the camera frames the clear part of the map. On phones it also folds and opens with a swipe (`swipe.ts`), which sets the height, `transform` and `opacity` directly while the panel moves and tells React only where it ended.
- Never show early, late or bunched for the TTC subway (`hasSchedule` in `scene.ts`): its live trip IDs point at timetable trips hours away.
- Buses and streetcars have GPS. Subway positions are estimated from predicted arrivals; the UI must say so.
- Montréal (`#/montreal/...`): buses are live, the metro is not, because STM publishes no metro positions or predictions. `src/live/schedule.ts` works out which trains run now. Never present those as live. Ask `isLive(city, route)`; metro ids start with `S`. When STM reports a line interrupted, its scheduled trains are hidden. What differs per city is in `src/live/cities.ts`.
- Schedule files expire (STM's runs to 2027-03-21). `deploy.yml` refreshes routely.ca every Monday.

The Worker deploys itself: Cloudflare Workers Builds runs `npm run build-live`, then `npx wrangler deploy`, on every push to main. Those two commands are set in the Cloudflare dashboard (routely-live → Settings → Builds), not in the repo. `wrangler.toml` must stay at the repo root. To deploy by hand:

```bash
npm run deploy-live      # Same thing from your machine. Needs `npx wrangler login` once
```

The Worker also serves `dist/`, so the live page works at `<worker address>/` with no `VITE_LIVE_API`. That variable (a GitHub Actions variable, `https://<worker address>/api/ttc`) is only for the copy on routely.ca, whose origin must be in `ALLOWED_ORIGINS`.

## Features

**Location search & dual endpoints:**
- Autocomplete location search via Photon Komoot API (300ms debounce, bounded to Montreal bbox)
- Origin + destination mode — expand from single location to dual endpoints
- Map pin mode — click-to-place on desktop, center-pin with confirm/cancel on mobile
- Location pills with clear buttons for each endpoint

**Route discovery:**
- Adjustable search radius per endpoint (100m–1000m, 50m steps) with slider and numeric input
- Routes within radius auto-selected; connecting routes shown when both endpoints set
- Metro/Bus tab switcher with independent mode toggles
- Bus route search filter (by number, direction, or name)
- "Clear all" button and route count display

**Map display:**
- Leaflet map with OpenStreetMap tiles, centered on Montreal (45.5017, -73.5673)
- Two-layer polylines (outline + fill) with unique colors from a 12-color palette
- Direction arrows sampled every 500m along route paths
- Route tooltips on hover (number + direction)
- Click a route to highlight it by dimming all others; click empty map to clear
- Stop markers with tooltips; nearest "board here" / "exit here" labels in dual-endpoint mode
- Origin (blue) and destination (red) markers with semi-transparent radius circles

**Sidebar & layout:**
- Floating panel with Figma UI3 aesthetic (backdrop blur, rounded corners, layered shadows)
- Collapsible sidebar — minimizes to a badge showing selected route count
- Responsive: fixed left panel on desktop (≥768px), bottom floating sheet on mobile (<768px, max 55vh)
- Animated transit strip in header (ASCII bus/metro icons)
- Selected routes listed first with visual divider, scrollable with thin custom scrollbar

**Dark mode:** Automatic via `prefers-color-scheme`, full dark palette with adjusted icons and toggle styling.

## Architecture

**Data pipeline:** `scripts/process-gtfs.ts` downloads GTFS data from STM, parses CSV files, simplifies polylines (Douglas-Peucker), and writes `public/routes-data.json` (~1.4MB). This file is gitignored and regenerated during CI deploy.

**App state:** All state lives in `App.tsx` — routes, selected route IDs, dual locations, search radii, mode toggles (bus/metro), highlight state. Props are drilled to child components; no state management library.

**Data flow:**
1. App loads `routes-data.json` on mount
2. User searches location via Photon API (geocoding.ts, 300ms debounce)
3. `geometry.ts` filters routes within radius using haversine + point-to-polyline distance
4. When both endpoints set, intersects route sets to find connecting routes
5. Selected routes render on Leaflet map with unique colors from a 12-color palette

**Key modules:**
- `geometry.ts` — haversine distance, point-to-segment/polyline distance, bearing, arrow sampling
- `geocoding.ts` — Photon Komoot API, bounded to Montreal bbox
- `types.ts` — RouteData, StopData, NearestStop, GeocodingResult, SelectedLocation
- `components/MapView.tsx` — Leaflet map with polylines, markers, stops, direction arrows
- `components/RouteList.tsx` — sidebar with Metro/Bus tabs, search filter, route selection
- `components/LocationSearch.tsx` — autocomplete with AbortController, dual-endpoint UI

**Styling:** CSS custom properties in `index.css`, light/dark mode via `prefers-color-scheme`. Geist font (`@fontsource/geist`) with system-ui fallbacks. BEM-like class names in `App.css`. Responsive breakpoint at 767px.

## CI/CD

Two GitHub Actions workflows:
- `deploy.yml` — on push to main and every Monday: runs `process-gtfs`, builds, deploys to GitHub Pages
- `refresh-gtfs.yml` — manual trigger: regenerates GTFS data and auto-commits if changed

Vite base path is `/mtl-bus-map/` for GitHub Pages.
