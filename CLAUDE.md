# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Routely ([routely.ca](https://routely.ca)): transit maps of Toronto, Montréal and Vancouver, in React + TypeScript + Vite. The homepage is a live 3D map; `/map` is an older Leaflet map of routes. The only backend is a small Cloudflare Worker that relays live data. `README.md` is the overview for people; keep it in step when pages, commands or deployment change.

## Commands

```bash
npm run dev              # Dev server at http://localhost:5173
npm run build            # TypeScript check + Vite build → dist/
npm run lint             # ESLint (flat config)
npm run preview          # Preview production build
npm run process-gtfs     # Download every agency's GTFS → public/routes-data-{montreal,ttc}.json (needed by /map)
npm run process-live     # Download every live agency's schedule → public/live/<agency>/ (needed by the homepage)
npm test                 # node:test via tsx: src/live, the live poller and the Worker
```

## Pages

- `/` (`index.html`, `src/live/`) — the live map, the homepage.
- `/map` (`map.html`, `src/main.tsx`, `src/App.tsx`) — the route map, which was the homepage before. The live map's city panel links to it.
- `/live` (`live.html`) — only a redirect to `/` that keeps the hash, so links shared before the swap still work. Don't delete it.

## Live page (`/`, `src/live/`)

The homepage: live 3D TTC vehicles, live STM buses, exo trains, and the STM metro and REM run from their timetables (MapLibre base map + a Three.js custom layer). In dev, `vite.config.ts` serves `/api/<agency>/*` with the same poller the Worker uses. Behind a proxy, start Vite with `NODE_USE_ENV_PROXY=1`.

- `scripts/process-live.ts` — static schedules. Surface routes must use TTC's "Surface Routes and Schedules for BusTime" file: the live feed's trip IDs match it and almost nothing in the file `process-gtfs` uses. Rapid transit comes from "Merged GTFS" and its IDs are prefixed `S`.
- If an agency's site refuses the download, `process-live` retries, then reuses the files the Worker already serves. STM refuses Cloudflare's builders now and then. Pull request previews are configured under `[previews]` in `wrangler.toml`.
- `build-live` also runs `process-gtfs`, because the Worker serves the route map (`/map`) too. If STM or TTC fails there, it reuses the published file; other agencies (RTL, STL, exo) are skipped.
- `shared/poller.ts` — the only code that calls an agency. One instance per agency serves everyone, and it reads feeds one entry at a time, because all agencies share 128 MB; feeds refresh about every 30 s upstream, so never poll faster, and never call an agency from the browser. STM has a daily request limit too.
- STM needs `STM_API_KEY`: a secret on the `routely-live` Worker, or an environment variable in dev. Never commit it. Previews keep their own secrets, so they don't have it. Without it `/api/stm/*` answers 501 and the page says live buses aren't available.
- exo needs `EXO_API_KEY`, set the same way (request it at <https://portail-developpeur.chrono-saeiv.com>). Without it, or while its feed fails, exo trains run from their timetable and the page says so (`source: "either"` in `cities.ts`). Its vehicle feed has GPS and trip ids that match the timetable, but its predictions seem to give delays by stop id rather than times, so `mixedLives` in `schedule.ts` adds them to the timetable, and places each train by its GPS where it has one. If none can be used, `unused` on `/api/exo/subway` shows what came. The REM publishes only a timetable and an alerts feed.
- An agency's rapid transit ids start with its letter: `S` (TTC, STM), `R` (REM), `X` (exo). `agencyOf`, `isLive` and `feedOf` in `cities.ts` read it. Each agency has its own folder in `public/live/`. The REM's and exo's are extras: if one can't be downloaded or reused, `process-live` writes an empty one and the map leaves it out. The REM's three routes are branches of line A; lists of lines show them as one (`asSigned`).
- `workers/live/` — Cloudflare Worker + ONE Durable Object around the pollers of every agency. Don't give each agency its own: on the free plan, two objects in steady use pass the daily limit (13,000 GB-s) and all live data stops until midnight UTC. The other free limit is 100,000 requests a day, for the Worker and the object each. The page finds it through `VITE_LIVE_API` at build time.
- `src/live/motion.ts` — position along a route, lateness, gaps. Pure and tested.
- `src/live/scene.ts` / `vehicles3d.ts` — map, camera, and 3D drawing. MapLibre and Three.js are most of the page's code, so `LiveApp` loads `scene.ts` with `import()` and the panels come first: anything the panels load must only take types from `scene.ts`, and shared values go in `facts.ts`. Every frame redraws the whole map, so while the camera rests, `pace` in `scene.ts` draws only as often as vehicles visibly move, and `send` in `vehicles3d.ts` uploads only the vehicles drawn. `panels.tsx` (left panel), `Dock.tsx` (bottom bar) — UI. Views live in the URL hash (`view.ts`).
- `src/live/models/` — the real vehicles, built in code from photos and published sizes: `subway.ts` (Toronto Rocket, T-1), `metro.ts` (Azur, MR-73), `trams.ts`, `buses.ts`, on top of `builder.ts`. `index.ts` says which piece goes where in a train; `models` in `cities.ts` says which vehicle runs on each line. Zoomed out, vehicles are plain tubes in their colour; they turn into the models between the widths in `REAL` (`scene.ts`). Where colour means something (early or late, or not the vehicle you follow), they stay plain.
- `src/live/trail.ts` — Back. Each history entry remembers how its view looked (map position, following, scroll). Links use `go`; changes within a view (direction, stop on a trip) use `swap`, which adds no Back step. `LiveApp` notes each step, not `CityApp`, which a change of city replaces before it could. Returning to the city must never re-centre the map. `close` (the ×, Escape, the city's name) skips every step back to the city panel; each entry knows how many that is (`home`). On a shared link there is none, so it opens the city panel as a new step. Leaving a close-up uses `Scene.rise`, which climbs before it crosses the map.
- City picker (`CityPicker.tsx`, on both pages): one button with the open city's name, which lists the cities. A row of buttons had no room for a fourth city, and on narrow phones pushed out the name Routely. Picking the open city closes everything and shows all of it. `lastCity.ts` remembers the last pick, and an address without a hash opens it (`trail.ts`). Shared links win and are not remembered. Links between the live map and `/map` carry the city in the hash.
- `src/live/stations.ts` — merges a station's platforms into one `Place`. Trips use platform ids, so match through `platforms`, never the place's own id. `arrivals.ts` lists what is coming to a place. `badges.ts` draws the line badges in map labels.
- How to move around, the same on phones and desktop: the city, then around here, then one stop, line or vehicle. Zooming in or pressing something goes closer; Back goes out. The map and the panel must always be about the same thing. From afar both show trains and lines. From the zooms in `nearness.ts`, streetcars and then buses grow in, and the panel lists what is coming to the stops around the middle of the map, or around the rider while the map's middle is within 800 m of them (`here`, `arrivalsAround`). The heading says which: "Around here" or "Near you". The soonest comes first. Near the rider, only vehicles they can walk to in time count, and what they can't reach goes last, in grey. Exploring elsewhere, nothing is greyed and no distance shows. Stops over 2.5 km from the rider (`WALKABLE`) give no walking times. Each line is listed once each way. The map names the first rows' stops (`setCatches` in `scene.ts`), and other stops are faint dots. The list never changes how vehicles look: whether a number shows depends on the zoom alone (`bullet`), and all are equally bright until someone points at or opens something. Marking only the listed vehicles was tried, and read as random. It asks for at most 12 street routes. With a stop open, only its own routes' buses and streetcars show (`serving` in `scene.ts`).
- On a phone the city panel starts folded to the search and the filter, so the map comes first. Pressing the search unfolds it.
- "Auto, Trains, Streetcars, Buses" in the city panel shows one kind at a time, not on/off switches: pressing the chosen one again, or Auto, goes back to choosing by zoom. A picked kind shows at every zoom, and the panel lists only that kind. A hollow square means the kind is running but not on the map now. It also hides the other kinds' lines, stations and stops (`only` in `scene.ts`). Opening a stop that kind doesn't serve shows everything until the rider leaves it.
- The location button follows the rider (`whereabouts.ts` for both pages, camera `"me"` in `scene.ts`): Douglas uses it in a moving car. Each fix moves the dot and keeps it in the middle of the clear map, at the rider's own zoom and bearing. Zooming, turning and pinching keep following; dragging the map stops it, though the dot still moves, and the button then returns to them. Opening something stops it too, and Back to that view resumes it. Pressing it while following switches location off. The panel gets a new location at most every 10 s and 25 m (`noted` in `LiveApp.tsx`), because every new stop near the rider asks for its times; `useFeeds` asks only for the new routes. "Nearest" and walking times still ask for the location once.
- Map labels: one per place. A street stop whose name mentions a station close by is that station's `part`: it shows as a dot, and the station's label lists its routes until zoom 17.4. The chosen stop (`pin`) is a map layer, not a DOM marker, so other labels move out of its way. Pointing at a stop fades its label and shows a card with arrivals (`showCard` in `scene.ts`), on the side that hides the least. The card waits up to 0.6 s for the times so that it appears once, complete, and it never changes side while it is open unless it no longer fits.
- The city map glides buses to their last GPS report; an open route draws them where they should be by now, often 200 m on. `handOver` in `scene.ts` joins the two both ways, so a vehicle never moves because you pressed it. A vehicle off its route stays at its GPS (`path`).
- Trains and stations must not look alike. A train's number has a point in its direction of travel (`heading` in `vehicles3d.ts`). A station's label lists its lines only where two or more meet.
- Pointing at a vehicle lights its route and fades the rest (`pointAt` in `scene.ts`): a veil over the base map, the route on top, with the branches its vehicles are on now (`network.json` has only one line each way), and the other vehicles and numbers dimmed. Keep it gentle: pointers often brush the wrong vehicle, so the route waits until the pointer rests (`DWELL`), and nothing on the map may flash. With a route or vehicle open, only the vehicle itself grows. Touch screens have no pointing; pressing a vehicle opens it, which already shows its route alone.
- Font: Geist. The panels use the variable file (`@fontsource-variable/geist`), a little thinner than usual: take a weight from `--regular`, `--medium` or `--strong` in `live.css`. Signs and line badges stay bold. The map's own labels, on both pages, use the fixed weights of `@fontsource/geist`. The labels load them through `font-faces` in `mapStyle.ts`, which has no `glyphs` address, so a `text-font` must be `Geist Regular` or `Geist SemiBold`.
- Look: after Vercel's Geist (<https://vercel.com/design.md>), dark or light. Flat neutral greys, 1px lines instead of shadows, 6px corners on controls and 8px on panels, and the line's colour as the only accent (`live.css` tokens). Rows and their lines run edge to edge in the panel, and a list's heading (`h2`) stays up while its rows scroll. Row and button heights come from `--row` and `--control`, which grow to 44px for touch. Rapid transit is drawn as a dark track bed with a thin coloured core.
- Route numbers follow TTC's Signage and Wayfinding Standards (2023, 3.5 and 3.6): bold condensed on a red plate, green for express, blue on white with a moon for night routes (`night`), and the direction in a strip below (`Sign` in `panels.tsx`). Lines are circles in Geist. Roboto Condensed stands in for TTC's Swiss 721, which isn't free. The line colours in TTC's schedule files are off, so `signs` in `cities.ts` swaps them for the drawn ones. `signOf` in `stations.ts` reads the branch (94A) and direction from a trip's destination. On the map there is no room for a direction strip, so `lettered` adds one letter: the branch in Toronto (100B), the direction in Montréal (165N; west is W, because 24O reads as 240). Live positions don't say either, so `boundOf` in `scene.ts` reads a route's schedule once one of its vehicles is on screen, and shows the number alone until then. Don't use TTC's logo. Montréal keeps STM's own colours, and its line and bus numbers use Mukta, which stands in for STM's FF Transit (also not free; `www.stm.info/img/metro_line_1.svg` shows the real one). Each city's fonts are `numbers` in `cities.ts`. STM says "North", never "Northbound" (`bound`), and its stop signs put NORD, SUD, EST or OUEST small under the number, in the same plate (`.plate`).
- Theme: `theme.ts` follows the device until the rider presses the button in the top bar (`Appearance.tsx`), which goes light, dark, live sky, then remembers it. Douglas asked for one button, no menu. `index.html` sets `data-theme` before the first paint. A new colour needs a value for both themes: `live.css` for the panels, `COLORS` in `mapStyle.ts` and `LAYERS` in `scene.ts` for the map. `Scene.setTheme` recolours the map in place. The route map (`/map`) has the same button and shares the choice.
- Live sky: `sky.ts` (pure, tested) turns the sun's height and direction over the city, and its weather, into a `Sky`: light or dark, tints for the map (`under`), the light on buildings and vehicles, the sun's glow, cloud shadows (`vehicles3d.ts`), rain and snow (`Falling.tsx`). It switches between dark and light with the sun 3° below the horizon, never through a mid grey, so names stay readable; a test checks their contrast at every hour and weather. Panels take a little of the ground's colour (`--sky`). The colours of a sunset come from the glow, which spreads from the sun's side; a warm tint over everything looked like sepia. While low, the sun shows on the edge of the clear map, in its true direction as the map turns (`placeSun`). `castShadows` in `scene.ts` draws building shadows from zoom 14.5; `SHADOW` and `STRETCH` cap their length on purpose.
- `weather.ts` — Environment Canada's current conditions (GeoMet `citypageweather-realtime`, marked experimental): observed at each city's main airport about once an hour, no key. `conditionOf` in `sky.ts` reads its English wording. The browser asks it directly, only while Live sky is on. Its licence needs the credit, which sits with the map credits in the "i". If it fails or is over 3 hours old, only the time of day shows. Open-Meteo was tried first: its free limit counts per address, so people who share one get refused.
- Map credits: always folded into the "i" until pressed, at the owner's request. OpenStreetMap wants its credit seen at least once, so the intro carries it (`note` in `LiveApp.tsx`). Keep both. The "i" also credits Subwaze, the design's inspiration, and its creator (`INSPIRED_BY` in `scene.ts`).
- `src/live/details.ts` — facts about one vehicle (progress, arrival at the end, neighbours). Pure and tested. Train lengths per line are in `cities.ts`.
- `/alerts` — TTC service alerts through the same poller. It is an extra: if it fails, the page must not say the live feed is down.
- `src/live/access.ts` — what someone who can't use stairs needs to know: whether a stop is accessible (`Access` in `liveTypes.ts`, from `wheelchair_boarding`) and which elevators are out. Wrong information can strand someone, so: unknown is said, never shown as accessible; old elevator reports don't count as "all working"; an elevator that is out comes before "step-free". TTC and TransLink report elevators in `/alerts` (kind `lift`). STM's come from `/lifts`, which reads the same public pages as its website (`metrolines/equipmentstatus`), not its open data, so it may break without notice; never send that page the API key. The REM's and exo's aren't published. STM's schedule still lists five stations with elevators as inaccessible (`opened` in `process-live.ts`).
- Don't show `wheelchair_accessible` from trips.txt. TTC says no for every streetcar, although all have ramps, and STM's value doesn't match what its own site says about the same bus (checked 23 December 2026).
- The panel folds to a small card; elements with the class `keep` stay visible. `Scene.covers` measures the panels so the camera frames the clear part of the map. On phones it also folds and opens with a swipe (`swipe.ts`), which sets the height, `transform` and `opacity` directly while the panel moves and tells React only where it ended.
- Never show early, late or bunched for the TTC subway (`hasSchedule` in `scene.ts`): its live trip IDs point at timetable trips hours away.
- Buses and streetcars have GPS. Subway positions are estimated from predicted arrivals; the UI must say so. A vehicle's card always carries one of three markers (`basisOf` in `motion.ts`): "Live" with a full green dot only for a recent GPS report, "Predicted" with half a dot when it is worked out from live arrival times or from GPS that has gone old, and "Scheduled" with a ring when only the timetable places it. Pressing it says why. Only "Live" is green.
- Lines 5 (Eglinton) and 6 (Finch West) run from their timetables (`planned` in `cities.ts`): TTC's feed leaves Line 5 out, and Line 6's arrival times have been stuck on 1 December 2026. Take a line out of `planned` once <https://gtfsrt.ttc.ca/trips/subway?format=text> has current times for it.
- Montréal (`#/montreal/...`): buses are live, exo trains can be, the metro and the REM are not, because nobody publishes their positions or predictions. `src/live/schedule.ts` works out which trains run now. Never present those as live. Ask `isLive(city, route, down)`. When STM reports a line interrupted, its scheduled trains are hidden. What differs per city is in `src/live/cities.ts`.
- Vancouver (`#/vancouver/...`): TransLink's live feeds cover buses only. SkyTrain, the West Coast Express and SeaBus run from the timetable, all with the prefix `S`; SeaBus is grouped with the trains but marked `boat`, so the page says ferry. Lines have no number, so their badge is their first letter. Its buses send no bearing (-1 in `VehicleRow`), so `face` in `scene.ts` turns them along their route. The route map doesn't have Vancouver (`routeMap`).
- TransLink needs `TRANSLINK_API_KEY`, set like STM's, and allows 1,000 requests a day per key. `Allowance` in `poller.ts` keeps under that in any 24 hours: 400 can be spent at once and the rest comes back evenly, and past half it asks less often instead of running out. The Durable Object stores what is left. Its terms ask for their notice to be shown (`legend` in `cities.ts`) and don't allow its logo.
- Clocks and timetables use the open city's zone: make formats with `zoned` (`zone.ts`), never with a fixed `timeZone`. Vancouver's is `Etc/GMT+7`, because B.C. stopped changing its clocks in 2026 and older browsers don't know that. Night routes are 3xx in Toronto and Montréal but N in Vancouver, where 3xx is Surrey: ask `isNight`.
- Schedule files expire (STM's runs to 2027-03-21, TTC's covers two weeks). `schedule.ts` carries the usual weekdays on for 14 days after that. `deploy.yml` refreshes routely.ca every Monday.

The Worker deploys itself: Cloudflare Workers Builds runs `npm run build-live`, then `npx wrangler deploy`, on every push to main. Those two commands are set in the Cloudflare dashboard (routely-live → Settings → Builds), not in the repo. `wrangler.toml` must stay at the repo root. To deploy by hand:

```bash
npm run deploy-live      # Same thing from your machine. Needs `npx wrangler login` once
```

The Worker also serves `dist/`, so the live page works at `<worker address>/` with no `VITE_LIVE_API`. That variable (a GitHub Actions variable, `https://<worker address>/api/ttc`) is only for the copy on routely.ca, whose origin must be in `ALLOWED_ORIGINS`.

## Route map (`/map`, `src/App.tsx`)

Everything from here to CI/CD is about this page only. It has no live data; all its searching happens in the browser.

**Location search & dual endpoints:**
- Autocomplete location search via Photon Komoot API (300ms debounce, bounded to the city's bbox)
- Origin + destination mode — expand from single location to dual endpoints
- Map pin mode — click-to-place on desktop, center-pin with confirm/cancel on mobile
- Location pills with clear buttons for each endpoint; a dropped pin is named by reverse geocoding
- The live map's city picker, with Montreal and Toronto. It opens on the city in the hash, or the last one picked, or Montreal. Changing city clears everything selected

**Route discovery:**
- Adjustable search radius per endpoint (100m–2000m, 50m steps, 200m to start) with a slider
- Routes within radius auto-selected; connecting routes shown when both endpoints set
- One tab per mode: Metro, Bus and Train in Montreal; Metro, Streetcar and Bus in Toronto
- Search filter on the bus and streetcar tabs (by number, direction, or name)
- Selected routes in their own list above the others (`SelectedRoutes`), with "Clear" and "Show stops". A row's square is filled with the route's colour on the map, or hollow when it isn't drawn

**Map display:**
- Leaflet map over the live map's own grey base map (`BaseMap.tsx` puts `mapStyle.ts` under Leaflet with `@maplibre/maplibre-gl-leaflet`; browsers without WebGL get OpenStreetMap tiles), starting on the chosen city (`cityConfig.ts`)
- Two-layer polylines (outline + fill) in a 12-color palette, whose colours must show on both the dark and the light map; metro lines keep the color of their signs
- Direction arrows every 500m along route paths, further apart when zoomed out
- Route tooltips on hover (number + direction)
- Click a route to highlight it by dimming all others; click empty map to clear
- Optional stop markers with tooltips; nearest stops say "board here" / "exit here" in dual-endpoint mode
- Location button (in the bottom bar) that follows the user as they move, until they drag the map
- Origin (blue) and destination (red) markers with semi-transparent radius circles

**Look and layout:**
- The live map's look, on purpose: `main.tsx` loads `live/live.css`, and the page is built from the same pieces (`.top`, `.panel`, `.dock`, `.row`, `.badge`, `.tag`, the appearance button, `swipeable`). `App.css` holds only what this page adds, and no colours of its own. So a change to those pieces in `live.css` changes both pages: check both
- Same places too: name, city and appearance on top, the panel under it, a bar along the bottom (`MapDock`), credits folded in the "i" (`Credits`)
- The panel folds to its count and the search. On phones (<768px) it is a sheet that swipes and starts folded, so the map comes first, and all of it scrolls; on desktop the two lists scroll by themselves
- `clearMiddle` in `mapVisualLayout.ts` finds the middle of the uncovered map, where chosen places land
- Intro window on the first visit (`welcomeSlides.ts`); the "i" in the bottom bar reopens it. After a change to the look, retake its pictures with `scripts/capture-intro.mjs`

### Architecture

**Data pipeline:** `scripts/process-gtfs.ts` downloads GTFS data from STM, RTL, STL, exo and TTC, parses CSV files, simplifies polylines (Douglas-Peucker), and writes `public/routes-data-montreal.json` and `public/routes-data-ttc.json` (about 1.5 MB each). They are gitignored and regenerated on every deploy. `-- --city=stm` or `-- --city=ttc` does one city.

**App state:** Shared state lives in `App.tsx` — city, routes, selected route IDs, dual locations, search radii, highlight state. Props are drilled to child components; no state management library.

**Data flow:**
1. App loads the city's routes file on mount and when the city changes
2. User searches location via Photon API (geocoding.ts, 300ms debounce)
3. `geometry.ts` filters routes within radius using haversine + point-to-polyline distance
4. When both endpoints set, intersects route sets to find connecting routes
5. Selected routes render on the Leaflet map

**Key modules:**
- `geometry.ts` — haversine distance, point-to-segment/polyline distance, bearing, arrow sampling
- `cityConfig.ts` — each city's center, bbox, data file and modes
- `geocoding.ts` — Photon Komoot API, search and reverse
- `types.ts` — RouteData, StopData, NearestStop, GeocodingResult, SelectedLocation
- `components/MapView.tsx` — Leaflet map with polylines, markers, stops, direction arrows
- `components/RouteList.tsx` — sidebar with a tab per mode, search filter, route selection
- `components/LocationSearch.tsx` — autocomplete with AbortController; `LocationSearchPair.tsx` is the dual-endpoint UI

## CI/CD

Every push to main deploys twice: GitHub Actions publishes routely.ca, and Cloudflare deploys the Worker (see "Live page").

- `deploy.yml` — on push to main, every Monday, or by hand: runs `process-gtfs`, `process-live` and the tests, builds, deploys to GitHub Pages. If any step fails, the site already up stays.
- `refresh-gtfs.yml` — left over from before `deploy.yml` refreshed the data. The routes files are gitignored, so it never finds a change to commit. GitHub has switched it off for inactivity.

The site is served from the root of routely.ca (`CNAME`), so Vite's base path is `/`. Set `VITE_BASE_PATH` to build for another path.
