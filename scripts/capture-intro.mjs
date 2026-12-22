#!/usr/bin/env node
/**
 * Regenerates the intro-modal screenshots from a running copy of the app.
 *
 *   node scripts/capture-intro.mjs http://localhost:5173 [page]
 *
 * Needs Playwright (with Chromium) resolvable through NODE_PATH or node_modules,
 * the route data files, and access to the OpenStreetMap tile servers.
 *
 * Place search is stubbed with the fixed PLACES below, so captures are
 * repeatable and do not depend on the Photon geocoder.
 *
 * The `live` page also needs its TTC API to answer, and WebGL (software
 * rendering is enough). It picks a real trip when it runs, so its pictures
 * differ from run to run: look at them before committing.
 *
 * To add another page, add an entry to PAGES with its own `shots` function.
 */
/* global process, Buffer, document, window, Image */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");

const OUT = fileURLToPath(new URL("../public/welcome/", import.meta.url));
const MAX_BYTES = 150 * 1024;
const BLUE = "#3A86FF";
const RED = "#E63946";

const VIEWPORTS = {
  desktop: { width: 1000, height: 720 },
  mobile: { width: 390, height: 844 },
};
/** Screenshots are 4:3 crops, saved at these pixel sizes. */
const OUTPUT = {
  desktop: { width: 960, height: 720 },
  mobile: { width: 780, height: 585 },
};

const PLACES = [
  { match: "mont-royal", name: "Station Mont-Royal, Montréal", lat: 45.52456, lng: -73.5818 },
  { match: "jean-talon", name: "Station Jean-Talon, Montréal", lat: 45.53922, lng: -73.61347 },
];

async function stubSearch(page) {
  await page.route("https://photon.komoot.io/**", (route) => {
    const q = (new URL(route.request().url()).searchParams.get("q") ?? "").toLowerCase();
    const features = PLACES.filter((p) => q.includes(p.match)).map((p, i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: { osm_id: i + 1, osm_type: "N", name: p.name },
    }));
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { features },
    });
  });
}

const METRO_TORONTO = { latitude: 43.6453, longitude: -79.3806 };
/** MapLibre draws into a canvas with nothing to wait on, so give it time. */
const rest = (page, ms = 14000) => page.waitForTimeout(ms);

/** Trips on a route that reach a stop downtown-ish in 5 to 9 minutes. */
async function upcomingTrips(page, route) {
  return page.evaluate(async (id) => {
    const get = async (p) => (await fetch(p)).json();
    const [trips, vehicles, file, stops] = await Promise.all([
      get(`api/ttc/route/${id}`),
      get("api/ttc/vehicles"),
      get(`live/ttc/routes/${id}.json`),
      get("live/ttc/stops.json"),
    ]);
    const stopById = new Map(stops.map((s) => [s[0], s]));
    const withGps = new Set(vehicles.rows.map((r) => r[2]));
    const now = Date.now() / 1000;
    const found = [];
    for (const [trip, , , calls] of trips.rows) {
      const entry = file.trips[trip];
      if (!entry || !withGps.has(trip)) continue;
      const pattern = file.patterns[entry[0]];
      const next = calls.find((c) => c[1] > now);
      if (!next || pattern.seqs.indexOf(next[0]) < 4) continue;
      const call = calls.find((c) => c[1] - now > 320 && c[1] - now < 540);
      const i = call ? pattern.seqs.indexOf(call[0]) : -1;
      if (i < 0 || i >= pattern.stops.length - 1) continue;
      const stop = stopById.get(pattern.stops[i]);
      const off = Math.hypot(stop[2] + 79.39, stop[3] - 43.65);
      found.push({ route: id, trip, stop: stop[0], lon: stop[2], lat: stop[3], off });
    }
    return found.sort((a, b) => a.off - b.off);
  }, route);
}

/** Centre of the bunched-vehicle highlight (purple) on the map, if it shows. */
async function findPurple(page, area) {
  const png = await page.screenshot({ clip: area, scale: "css" });
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width: img.width, height: img.height });
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    const hits = [];
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (b > 200 && r > 110 && r < 200 && g < 140) {
        hits.push({ x: (i / 4) % img.width, y: Math.floor(i / 4 / img.width) });
      }
    }
    // The densest spot, so that two clusters don't average to empty map.
    let best = null;
    for (const h of hits) {
      const near = hits.filter((o) => Math.hypot(o.x - h.x, o.y - h.y) < 40).length;
      if (!best || near > best.near) best = { ...h, near };
    }
    return best;
  }, `data:image/png;base64,${png.toString("base64")}`);
}

/** Drags the MapLibre map so the screen point `from` lands on `to`. */
async function slide(page, start, from, to) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + to.x - from.x, start.y + to.y - from.y, { steps: 10 });
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.waitForTimeout(600);
}

/** Phones: scrolls the sheet to `selector` and crops the map plus the sheet's top. */
async function sheetCrop(page, selector, mapHeight) {
  if (selector) {
    await page.locator(".panel").evaluate((panel, sel) => {
      const el = panel.querySelector(sel);
      panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 14;
    }, selector);
  }
  const sheet = await page.locator(".panel").boundingBox();
  return { x: 0, y: sheet.y - mapHeight, width: 390, height: 292.5 };
}

async function liveShots(page, variant) {
  const mobile = variant === "mobile";
  const whole = { x: 0, y: 0, width: 960, height: 720 };
  const home = page.url();
  const open = async (hash, ms) => {
    await page.goto(`${home}#/${hash}`);
    await rest(page, ms);
  };

  // 1. The whole city.
  await page.waitForSelector(".modes b", { timeout: 30000 });
  await rest(page, 16000);
  if (mobile) {
    // Downtown starts behind the sheet: pull it up into view.
    await slide(page, { x: 195, y: 330 }, { x: 195, y: 420 }, { x: 195, y: 345 });
    await rest(page, 8000);
  }
  await save(page, "live-city", variant, mobile ? await sheetCrop(page, null, 185) : whole);

  // 2. One vehicle on its way to a stop.
  let found = false;
  for (const route of ["504", "501", "505", "506"]) {
    for (const t of (await upcomingTrips(page, route)).slice(0, 3)) {
      await page.context().setGeolocation({ latitude: t.lat + 0.0012, longitude: t.lon + 0.0006 });
      await open(`trip/${t.route}/${t.trip}/${t.stop}`, 4000);
      // Skip vehicles that are on a detour or otherwise placed without GPS.
      if (!(await page.locator(".panel .fresh").innerText()).includes("GPS from")) continue;
      await page.getByRole("button", { name: "Tell me when to leave" }).click();
      await rest(page);
      found = true;
      break;
    }
    if (found) break;
  }
  if (!found) throw new Error("No suitable trip in the feed right now; try again later.");
  if (mobile) {
    const crop = await sheetCrop(page, ".hero-time", 160);
    const tag = await page.locator(".tag").boundingBox();
    const at = { x: tag.x + tag.width / 2, y: tag.y + tag.height };
    await slide(page, { x: 195, y: 250 }, at, { x: 195, y: crop.y + 70 });
    await rest(page, 8000);
    await save(page, "live-trip", variant, crop);
  } else {
    await save(page, "live-trip", variant, whole);
  }

  // 3. The route with the most to show: prefer both bunching and a long gap.
  let best = null;
  for (const hash of ["501/0", "501/1", "504/0", "504/1", "505/0", "506/1", "510/0", "512/0"]) {
    await open(`route/${hash}`, 2500);
    const text = await page.locator(".panel .summary").innerText({ timeout: 5000 }).catch(() => "");
    const count = (re) => Number(re.exec(text)?.[1] ?? 0);
    const bunched = count(/(\d+) bunched/);
    // A detour shows up as vehicles tens of minutes "late" or "early": avoid it.
    const odd = /\b[2-9]\d min (late|early)/.test(await page.locator(".panel").innerText());
    const score = (odd ? -10 : 0) + (bunched ? Math.min(bunched, 4) + (count(/(\d+) long/) ? 5 : 0) : 0);
    if (!best || score > best.score) best = { hash, score };
  }
  await open(`route/${best.hash}`);
  // Zoom in on the bunched vehicles. The keyboard zooms about the middle of the
  // unobstructed map, so bring the spot there first.
  const area = mobile
    ? { x: 0, y: 70, width: 390, height: 360 }
    : { x: 400, y: 60, width: 540, height: 600 };
  const middle = mobile ? { x: 195, y: 246 } : { x: 670, y: 360 };
  const start = mobile ? { x: 100, y: 150 } : { x: 700, y: 150 };
  const centre = async (to) => {
    const spot = await findPurple(page, area);
    if (spot) await slide(page, start, { x: area.x + spot.x, y: area.y + spot.y }, to);
  };
  for (let zoom = 0; zoom < 2; zoom++) {
    await centre(middle);
    await page.locator("canvas.maplibregl-canvas").focus();
    await page.keyboard.press("Equal");
    await rest(page, 5000);
  }
  await centre(mobile ? { x: 195, y: (await sheetCrop(page, ".summary", 0)).y - 80 } : middle);
  await rest(page, 8000);
  await save(page, "live-route", variant, mobile ? await sheetCrop(page, ".summary", 165) : whole);
}

/** Waits for map tiles and animations to finish. */
async function settle(page) {
  await page.waitForTimeout(900);
  await page.waitForFunction(
    () => [...document.querySelectorAll("img.leaflet-tile")].every((t) => t.complete && t.naturalWidth),
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(500);
}

async function pickPlace(page, placeholder, query) {
  await page.getByPlaceholder(placeholder).fill(query);
  await page.locator(".location-search-dropdown-item").first().click();
  await settle(page);
}

async function markerCentre(page, colour) {
  const box = await page
    .locator(`.leaflet-marker-icon div:not([class])[style*="background:${colour}"]`)
    .boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Pans so the screen point `from` lands on `to`. */
async function drag(page, from, to) {
  const view = page.viewportSize();
  // Start in the map's top strip, clear of the panels and controls.
  const start = { x: view.width * 0.6, y: 90 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + to.x - from.x, start.y + to.y - from.y, { steps: 12 });
  await page.waitForTimeout(250); // no inertia fling
  await page.mouse.up();
  await settle(page);
}

/** Zooms in `levels` times and leaves the midpoint of the markers at `target`. */
async function frame(page, colours, target, levels) {
  const middle = async () => {
    const pts = [];
    for (const c of colours) pts.push(await markerCentre(page, c));
    return {
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
    };
  };
  await drag(page, await middle(), target);
  for (let i = 0; i < levels; i++) {
    await page.locator(".leaflet-control-zoom-in").click();
    await settle(page);
    await drag(page, await middle(), target);
  }
}

/** Crops, resizes and saves as WebP, lowering quality until under MAX_BYTES. */
async function save(page, id, variant, clip) {
  const png = await page.screenshot({ clip });
  const size = OUTPUT[variant];
  const encoder = await page.context().newPage();
  let data;
  for (let quality = 0.86; quality >= 0.4; quality -= 0.06) {
    const url = await encoder.evaluate(
      async ({ src, size, quality }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement("canvas");
        Object.assign(canvas, size);
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, size.width, size.height);
        return canvas.toDataURL("image/webp", quality);
      },
      { src: `data:image/png;base64,${png.toString("base64")}`, size, quality },
    );
    data = Buffer.from(url.split(",")[1], "base64");
    if (data.length <= MAX_BYTES) break;
  }
  await encoder.close();
  writeFileSync(`${OUT}${id}-${variant}.webp`, data);
  console.log(`${id}-${variant}.webp  ${Math.round(data.length / 1024)} KB`);
}

async function mapShots(page, variant) {
  const mobile = variant === "mobile";
  const panelToggle = page.locator(".sidebar-toggle");
  await page.waitForSelector(".lsp", { timeout: 30000 });
  await settle(page);

  // 1. One place: every line passing nearby.
  await pickPlace(page, "Search a location...", "mont-royal");
  if (mobile) {
    await frame(page, [BLUE], { x: 195, y: 225 }, 1);
    await save(page, "nearby", variant, { x: 0, y: 128, width: 390, height: 292.5 });
  } else {
    await frame(page, [BLUE], { x: 565, y: 270 }, 1);
    await save(page, "nearby", variant, { x: 0, y: 0, width: 720, height: 540 });
  }

  // 2. Two places: single lines that serve both.
  await page.locator(".lsp-add-dest").click();
  await pickPlace(page, "Destination...", "jean-talon");
  if (mobile) {
    // Collapse the sheet and open the list of selected routes.
    await panelToggle.click();
    await page.locator(".sidebar-badge-count").click();
    await settle(page);
  }
  // Crop for phones: the map above the list, plus the top of the list.
  const listCrop = async () => {
    const list = await page.locator(".selected-island-content").boundingBox();
    return { x: 0, y: Math.max(0, list.y - 180), width: 390, height: 292.5 };
  };
  if (mobile) {
    const { y } = await listCrop();
    await frame(page, [BLUE, RED], { x: 195, y: y + 95 }, 2);
    await save(page, "direct", variant, await listCrop());
  } else {
    await frame(page, [BLUE, RED], { x: 615, y: 385 }, 2);
    await save(page, "direct", variant, { x: 0, y: 56, width: 880, height: 660 });
  }

  // 3. One line picked out, with its stops.
  await page.locator(".show-stops-toggle").click();
  // The last bus in the list is drawn on top, so its colour stays readable.
  const last = page.locator(".selected-island-items .route-item").last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await settle(page);
  await save(
    page,
    "direction",
    variant,
    mobile ? await listCrop() : { x: 0, y: 180, width: 720, height: 540 },
  );
}

const PAGES = {
  map: {
    path: "",
    storage: { "routely-welcome-dismissed-v2": "1" },
    shots: mapShots,
  },
  live: {
    path: "live.html",
    storage: { "routely-live-intro-dismissed-v1": "1" },
    // WebGL without a graphics card.
    launch: { args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] },
    context: { geolocation: METRO_TORONTO, permissions: ["geolocation"] },
    shots: liveShots,
  },
};

const [baseUrl, pageName = "map"] = process.argv.slice(2);
const target = PAGES[pageName];
if (!baseUrl || !target) {
  console.error(`usage: node scripts/capture-intro.mjs <base-url> [${Object.keys(PAGES).join("|")}]`);
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(target.launch);
try {
  for (const [variant, viewport] of Object.entries(VIEWPORTS)) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      colorScheme: "light",
      reducedMotion: "reduce",
      ...target.context,
    });
    await context.addInitScript((entries) => {
      for (const [k, v] of Object.entries(entries)) window.localStorage.setItem(k, v);
    }, target.storage);
    const page = await context.newPage();
    await stubSearch(page);
    await page.goto(new URL(target.path, `${baseUrl.replace(/\/?$/, "/")}`).href);
    await target.shots(page, variant);
    await context.close();
  }
} finally {
  await browser.close();
}
