# Routely

A live 3D map of transit in Toronto, Montréal and Vancouver, at [routely.ca](https://routely.ca).

![The live map of Toronto, with trains, streetcars and buses moving along their lines](public/welcome/live-city-desktop.webp)

## What it does

**Live map ([routely.ca](https://routely.ca))**

- Shows TTC trains, streetcars and buses, STM buses and metro, the REM, exo trains, and TransLink buses, SkyTrain, West Coast Express and SeaBus, moving on a 3D map.
- Search for a stop or route, or share your location, to see what is coming and when.
- Follow one vehicle: its next stops, its progress, and what is ahead and behind.
- Pick your stop and it suggests when to leave, from a rough walking estimate.
- Shows long gaps, bunched vehicles and service alerts.
- Every view has its own link, so you can share a stop, a route or a trip.
- An optional Live sky appearance: the map follows the sun and the weather over the city.

**Route map ([routely.ca/map](https://routely.ca/map))**

- Search for a place or drop a pin to see every line that passes nearby.
- Add a destination to see the direct lines between the two. It doesn't plan transfers.

### How live is it?

| | Where positions come from |
| --- | --- |
| TTC buses and streetcars | GPS, about every 30 seconds. Movement in between is estimated. |
| TTC subway | Estimated from the TTC's predicted arrivals |
| TTC Lines 5 and 6 | The timetable. The TTC's live feed has no usable times for them. |
| STM buses | GPS, about every 30 seconds. Movement in between is estimated. |
| exo trains | GPS and predicted arrivals with a key, the timetable without one |
| Montréal metro and REM | The timetable. Neither publishes live positions. |
| TransLink buses | GPS with a key, about every 30 seconds, and every few minutes on a busy day: TransLink allows 1,000 requests a day |
| SkyTrain, West Coast Express and SeaBus | The timetable. TransLink's live feeds only cover buses. |

## Run it locally

You need Node.js 22, the version the site is built with.

```bash
npm ci
npm run process-live     # Schedules for the live map
npm run process-gtfs     # Routes for the route map
npm run dev
```

Open <http://localhost:5173> for the live map and <http://localhost:5173/map> for the route map. The two `process` commands download the agencies' schedules. Run them again when you want newer ones.

Live TTC data needs no key. For live STM buses and metro alerts, get a free key from [STM's developer portal](https://portail.developpeurs.stm.info/apihub/) and start the server with it:

```bash
STM_API_KEY=your-key npm run dev
```

Live exo trains need a free key too, from [exo's developer portal](https://portail-developpeur.chrono-saeiv.com), as `EXO_API_KEY`.

Live Vancouver buses need a free key from [TransLink](https://developer.translink.ca), as `TRANSLINK_API_KEY`.

Without keys, the Montréal and Vancouver maps still work and show trains from their timetables. Never commit a key.

### Other commands

| Command | What it does |
| --- | --- |
| `npm test` | Runs the unit tests |
| `npm run lint` | Runs ESLint |
| `npm run build` | Checks types and builds the site into `dist/` |
| `npm run preview` | Serves the built site |

## How it works

```
Agencies' live feeds → Cloudflare Worker → live map
Agencies' schedules  → build scripts     → live map and route map
```

- **Live map** (`src/live/`): React, MapLibre and Three.js.
- **Route map** (`src/App.tsx`, `src/components/`): React and Leaflet, in the live map's style. It searches routes in the browser.
- **Worker** (`workers/live/`): reads each agency's feeds once on behalf of every visitor, and holds the STM, exo and TransLink keys. The code that reads the feeds is in `shared/poller.ts`, which the dev server uses too.
- **Build scripts** (`scripts/`): turn the published schedules into the files the two maps load. Those files are generated, not committed.

[CLAUDE.md](CLAUDE.md) has the details: design decisions, data quirks and what to watch for when changing things.

## Deployment

Every push to `main` deploys two copies of the site:

- **routely.ca**, on GitHub Pages, through [`deploy.yml`](.github/workflows/deploy.yml). It also runs every Monday to refresh the schedules.
- **The `routely-live` Worker**, through Cloudflare Workers Builds. It serves the live data to both copies.

| Setting | Where | What for |
| --- | --- | --- |
| `STM_API_KEY` | Secret on the Worker | Live STM buses and metro alerts |
| `EXO_API_KEY` | Secret on the Worker | Live exo trains |
| `TRANSLINK_API_KEY` | Secret on the Worker | Live Vancouver buses |
| `VITE_LIVE_API` | GitHub Actions variable | Tells routely.ca where the Worker is: `https://<worker address>/api/ttc` |
| `ALLOWED_ORIGINS` | `wrangler.toml` | Sites allowed to read the Worker's data |

## Known limits

- The route map covers Toronto and Montréal only.
- The route map is built to include RTL and exo routes, but their downloads currently fail during deploys, so the published map doesn't have them.
- Schedules expire. If the deploys stop, the maps go out of date.

## Data and credits

- TTC: [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/)
- STM, REM and exo: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- TransLink: [terms of use](https://www.translink.ca/about-us/doing-business-with-translink/app-developer-resources/gtfs/gtfs-data). Route and arrival data used in this product or service is provided by permission of TransLink. TransLink assumes no responsibility for the accuracy or currency of the data used in this product or service.
- Weather for the Live sky appearance: Environment and Climate Change Canada, [Data Server End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en/)
- Maps: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, with tiles from [OpenFreeMap](https://openfreemap.org)
- Place search on the route map: [Photon](https://photon.komoot.io)

The live map is inspired by [Subwaze](https://subwaze.io/), a live 3D map of the New York subway by [@gritty_grossman](https://x.com/gritty_grossman).

Routely is not affiliated with the TTC, the STM or any other agency.
