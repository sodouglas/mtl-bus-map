/**
 * Builds the static half of the live page from the agencies' published schedules.
 *
 * TTC: surface routes MUST come from "Surface Routes and Schedules for BusTime": its
 * trip IDs are the ones the live feed uses. The general TTC schedule (used by
 * process-gtfs.ts) shares almost none of them. Rapid transit comes from the
 * "Merged GTFS", which matches the live subway feed.
 *
 * STM: the metro has no live positions or predictions, so its files also say which days
 * each trip runs and the page works out what should be moving now. Buses are live, and
 * their feed uses this schedule's trip IDs.
 *
 * REM: like the metro, only a timetable. exo trains: live with a key, and from the timetable
 * without one, so its files say which days each trip runs too.
 *
 * TransLink: buses are live with a key. SkyTrain, the West Coast Express and SeaBus only have a timetable.
 *
 * Usage: npm run process-live [-- ttc|stm|rem|exo|translink] [--fresh]
 *
 * Output (public/live/<agency>/, gitignored):
 *   network.json      routes + one simplified line per direction, for the city view
 *   stops.json        every stop with the routes that serve it
 *   routes/<id>.json  shapes, stop patterns and trip times for one route
 */
import JSZip from "jszip";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import type { Access, Mode, NetworkFile, NetworkRoute, Pattern, RouteFile, Service, ShapePoint, StopRow } from "../shared/liveTypes.ts";
import { snap } from "../src/live/motion.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cacheDir = join(root, "scripts/.gtfs-cache/live");
const CKAN = "https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset";

interface Source {
  file: string;
  url: string;
  prefix: string;
  keep: (id: string, type: string) => boolean;
  /** Include the calendar, for routes with no live feed. */
  calendar?: boolean;
  /** Keep every platform's own id, because the live feeds use them. */
  platforms?: boolean;
  /** The schedule doesn't say how far along the line each stop is. */
  measure?: boolean;
  tidy?: (name: string) => string;
  /** What riders call a line, when it isn't the short name in the file. */
  short?: (given: string, long: string) => string;
  /** What a trip's sign says about where it goes. Without it, `tidy`. */
  sign?: (head: string) => string;
  /** Its elevator status goes by the station's number, so keep that. */
  numbered?: boolean;
  /** Stations the file still calls inaccessible although they have elevators by now. */
  opened?: string[];
  /** For routes without a colour in the file. */
  color?: string;
}

const TTC: Source[] = [
  {
    file: "surface.zip",
    url: `${CKAN}/bd4809dd-e289-4de8-bbde-c5c00dafbf4f/resource/28514055-d011-4ed7-8bb0-97961dfe2b66/download/surfacegtfs.zip`,
    prefix: "",
    keep: (_id, type) => type === "0" || type === "3",
  },
  {
    file: "complete.zip",
    url: `${CKAN}/b811ead4-6eaf-4adb-8408-d389fb5a069c/resource/c920e221-7a1c-488b-8c5b-6d8cd4e85eaf/download/completegtfs.zip`,
    // Prefixed because the surface file also has routes "1" and "2" (shuttle buses).
    prefix: "S",
    keep: (id) => ["1", "2", "4", "5", "6"].includes(id),
    // Lines 5 and 6 run from their timetables. The others have a live feed.
    calendar: true,
    platforms: true,
  },
];

const STM: Source[] = [
  {
    file: "stm.zip",
    url: "https://www.stm.info/sites/default/files/gtfs/gtfs_stm.zip",
    prefix: "S",
    keep: (_id, type) => type === "1",
    calendar: true,
    measure: true,
    // "Station Longueuil-Université de Sherbrooke -Zone B" → the name on the wall.
    tidy: (name) => name.replace(/^(Station|Ligne \d+ -) /i, "").replace(/ -Zone \w+$/, ""),
    numbered: true,
    // STM's own metro pages show elevators here (checked 23 December 2026).
    opened: ["Atwater", "D'Iberville", "Outremont", "Place-Saint-Henri", "Édouard-Montpetit"],
  },
  {
    file: "stm.zip",
    url: "https://www.stm.info/sites/default/files/gtfs/gtfs_stm.zip",
    prefix: "",
    keep: (_id, type) => type === "3",
    measure: true,
  },
];

const REM: Source[] = [
  {
    file: "rem.zip",
    url: "https://gtfs.gpmmom.ca/gtfs/gtfs.zip",
    prefix: "R",
    keep: () => true,
    calendar: true,
    // "Station McGill - Quai 1" → "McGill", which joins the metro's station. "A4 - Deux-Montagnes / A1 - Brossard" → "Deux-Montagnes / Brossard".
    tidy: (name) => name.replace(/^Station /i, "").replace(/( -)? Quai \d+$/i, "").replace(/\bA\d - /g, "").replace("Du-Ruisseau", "Du Ruisseau"),
    // Every line ends at Brossard (A1), so its other end tells them apart: A4, A3, or A1 for the one that turns back at Bois-Franc.
    short: (given) => given.split("-")[0],
  },
];

const EXO: Source[] = [
  {
    file: "exo-trains.zip",
    url: "https://exo.quebec/uploads/ressources-telechargeables/a-propos/donnees-ouvertes/trains/google_transit.zip",
    prefix: "X",
    keep: (_id, type) => type === "2",
    calendar: true,
    platforms: true,
    // "Gare Vendôme" → "Vendôme", which joins the metro's station. "11 - Vaudreuil/Hudson" → "Vaudreuil/Hudson".
    tidy: (name) => name.replace(/^Gare (?!Centrale)/i, "").replace(/^\d+ - /, ""),
    // The file says VH. Signs and maps say 11.
    short: (given, long) => /^(\d+) - /.exec(long)?.[1] ?? given,
  },
];

/**
 * "119 Kingsway/To Metrotown Station" and "Expo Line To Waterfront" → where they go. "099 UBC" → "UBC".
 * TransLink's signs name the number apart, and the page does too.
 */
const destination = (head: string) => head.replace(/^[A-Z]?\d+ /, "").replace(/^.*[\s/]To /i, "").replace(/ NightBus$/, "");

const TRANSLINK: Source[] = [
  {
    file: "translink.zip",
    url: "https://gtfs-static.translink.ca/gtfs/google_transit.zip",
    prefix: "S",
    // SkyTrain, West Coast Express, SeaBus.
    keep: (_id, type) => ["1", "2", "4"].includes(type),
    calendar: true,
    platforms: true,
    // "Waterfront Station @ Platform 1", "Waterfront Station Eastbound" → "Waterfront", which joins all three.
    tidy: (name) => name.replace(/ (@ .*|(North|South|East|West)bound|Unload Only)$/, "").replace(/ Station$/, ""),
    // They have names, not numbers. A badge has room for one letter.
    short: (_given, long) => long[0],
    sign: destination,
  },
  {
    file: "translink.zip",
    url: "https://gtfs-static.translink.ca/gtfs/google_transit.zip",
    prefix: "",
    keep: (_id, type) => type === "3",
    // The file says 099. Signs say 99.
    short: (given) => given.replace(/^0+/, ""),
    sign: destination,
    color: "0b5cab",
  },
];

/** STM's bus signs only say which way they go. The page wants "West towards Station Atwater". */
const COMPASS: Record<string, string> = { Nord: "North", Sud: "South", Est: "East", Ouest: "West" };

function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** stop_times.txt is over 500 MB, past V8's string limit, so files are streamed. */
function eachRow(zip: JSZip, name: string, onRow: (get: (col: string) => string) => void): Promise<void> {
  const file = zip.file(name);
  if (!file) throw new Error(`${name} missing from GTFS zip`);
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder();
    let rest = "";
    let cols: Map<string, number> | null = null;
    let row: string[] = [];
    const get = (col: string) => row[cols!.get(col) ?? -1] ?? "";
    const take = (raw: string) => {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (!line) return;
      if (!cols) {
        cols = new Map(splitCsv(line.replace(/^\uFEFF/, "")).map((c, i) => [c, i]));
        return;
      }
      row = splitCsv(line);
      onRow(get);
    };
    file
      .nodeStream()
      .on("data", (chunk: Buffer) => {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
        rest = lines.pop()!;
        for (const l of lines) take(l);
      })
      .on("end", () => {
        take(rest);
        resolve();
      })
      .on("error", reject);
  });
}

class Unreachable extends Error {}

/** Agencies' sites refuse or drop a request now and then, so give each a few tries. */
async function fetchFile(url: string): Promise<Buffer> {
  for (let wait = 5; ; wait *= 3) {
    let why: string;
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      why = `HTTP ${res.status}`;
    } catch (e) {
      why = e instanceof Error ? e.message : String(e);
    }
    if (wait > 45) throw new Unreachable(`${url}: ${why}`);
    console.warn(`  ${why}, trying again in ${wait} s`);
    await new Promise((done) => setTimeout(done, wait * 1000));
  }
}

const fresh = new Set<string>();

async function download(url: string, file: string): Promise<JSZip> {
  mkdirSync(cacheDir, { recursive: true });
  const path = join(cacheDir, file);
  if (!existsSync(path) || (process.argv.includes("--fresh") && !fresh.has(file))) {
    fresh.add(file);
    console.log(`  downloading ${file}`);
    const zip = await fetchFile(url);
    // exo's old addresses answer with a web page, not an error, since the files moved.
    if (zip.toString("latin1", 0, 2) !== "PK") throw new Unreachable(`${url}: not a zip file`);
    writeFileSync(path, zip);
  }
  return JSZip.loadAsync(readFileSync(path));
}

const seconds = (t: string) => {
  const [h, m, s] = t.split(":").map(Number);
  return h * 3600 + m * 60 + s;
};

/** Douglas-Peucker in metres; keeps each vertex's original distance along the line. */
function simplify(pts: ShapePoint[], tolerance: number): ShapePoint[] {
  if (pts.length < 3) return pts;
  const kx = 111320 * Math.cos((pts[0][1] * Math.PI) / 180);
  const ky = 111320;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const dx = (pts[b][0] - pts[a][0]) * kx;
    const dy = (pts[b][1] - pts[a][1]) * ky;
    const len2 = dx * dx + dy * dy;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = (pts[i][0] - pts[a][0]) * kx;
      const py = (pts[i][1] - pts[a][1]) * ky;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

async function build(folder: string, sources: Source[]): Promise<void> {
  const outDir = join(root, "public/live", folder);
  const network: NetworkFile = { generated: new Date().toISOString(), routes: [] };
  const stopRows = new Map<string, StopRow>();

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "routes"), { recursive: true });

  for (const src of sources) {
    const tidy = src.tidy ?? ((name: string) => name);
    console.log(src.file);
    const zip = await download(src.url, src.file);

    const routes = new Map<string, NetworkRoute>();
    await eachRow(zip, "routes.txt", (g) => {
      const id = g("route_id");
      const type = g("route_type");
      if (!src.keep(id, type)) return;
      const mode: Mode = src.prefix ? "subway" : type === "0" ? "streetcar" : "bus";
      routes.set(id, { id: src.prefix + id, short: src.short?.(g("route_short_name"), g("route_long_name")) ?? g("route_short_name"), name: tidy(g("route_long_name")), mode, color: `#${g("route_color") || (src.color ?? "da251d")}`, ...(type === "4" && { boat: true }), lines: [] });
    });

    const services: Service[] = [];
    const serviceAt = new Map<string, number>();
    if (src.calendar) {
      const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
      await eachRow(zip, "calendar.txt", (g) => {
        serviceAt.set(g("service_id"), services.push({ days: days.map(g).join(""), from: g("start_date"), to: g("end_date"), added: [], removed: [] }) - 1);
      });
      await eachRow(zip, "calendar_dates.txt", (g) => {
        const id = g("service_id");
        if (!serviceAt.has(id)) serviceAt.set(id, services.push({ days: "0000000", from: "", to: "", added: [], removed: [] }) - 1);
        services[serviceAt.get(id)!][g("exception_type") === "1" ? "added" : "removed"].push(g("date"));
      });
    }

    interface Trip { route: string; dir: number; head: string; shape: string; service: number | undefined }
    const trips = new Map<string, Trip>();
    const usedShapes = new Set<string>();
    await eachRow(zip, "trips.txt", (g) => {
      if (!routes.has(g("route_id"))) return;
      trips.set(g("trip_id"), { route: g("route_id"), dir: Number(g("direction_id")) || 0, head: (src.sign ?? tidy)(g("trip_headsign")), shape: g("shape_id"), service: serviceAt.get(g("service_id")) });
      usedShapes.add(g("shape_id"));
    });

    const stops = new Map<string, { name: string; lon: number; lat: number; access: number; number: string }>();
    // STM gives an interchange one stop per line. Riders see one station.
    const station = new Map<string, string>();
    const sameName = new Map<string, string>();
    await eachRow(zip, "stops.txt", (g) => {
      const name = tidy(g("stop_name"));
      stops.set(g("stop_id"), { name, lon: Number(g("stop_lon")), lat: Number(g("stop_lat")), access: src.opened?.includes(name) ? 1 : Number(g("wheelchair_boarding")) || 0, number: g("stop_code") });
    });

    const shapes = new Map<string, [number, ShapePoint][]>();
    await eachRow(zip, "shapes.txt", (g) => {
      const id = g("shape_id");
      if (!usedShapes.has(id)) return;
      if (!shapes.has(id)) shapes.set(id, []);
      shapes.get(id)!.push([Number(g("shape_pt_sequence")), [Number(g("shape_pt_lon")), Number(g("shape_pt_lat")), Number(g("shape_dist_traveled"))]]);
    });

    // TTC publishes subway distances in kilometres and surface ones in metres, so
    // scale every shape to its real length instead of trusting the unit.
    // STM publishes none, so there each vertex simply gets its real distance.
    const metresPerUnit = new Map<string, number>();
    for (const [id, rows] of shapes) {
      rows.sort((x, y) => x[0] - y[0]);
      let real = 0;
      const given = rows[rows.length - 1][1][2] > 0;
      for (let i = 1; i < rows.length; i++) {
        const [ax, ay] = rows[i - 1][1];
        const [bx, by] = rows[i][1];
        real += Math.hypot((bx - ax) * 111320 * Math.cos((ay * Math.PI) / 180), (by - ay) * 111320);
        if (!given) rows[i][1][2] = real;
      }
      const k = real / (rows[rows.length - 1][1][2] || real);
      metresPerUnit.set(id, k);
      for (const [, p] of rows) p[2] *= k;
    }

    interface Build { file: RouteFile; shapeAt: Map<string, number>; patternAt: Map<string, number>; profileAt: Map<string, number>; uses: number[] }
    const builds = new Map<string, Build>();
    for (const [id, r] of routes) {
      builds.set(id, {
        file: { id: r.id, shapes: [], patterns: [], profiles: [], ...(src.calendar && { services }), trips: {} },
        shapeAt: new Map(), patternAt: new Map(), profileAt: new Map(), uses: [],
      });
    }

    const index = <T>(at: Map<string, number>, list: T[], key: string, make: () => T): number => {
      let i = at.get(key);
      if (i === undefined) {
        i = list.push(make()) - 1;
        at.set(key, i);
      }
      return i;
    };

    /** What the file says of each stop, by route: an interchange kept as one stop can be accessible for one line only. */
    const boarding = new Map<string, Map<string, number>>();

    type Call = [seq: number, stop: string, time: number, dist: number];
    const finish = (tripId: string, calls: Call[]) => {
      const trip = trips.get(tripId)!;
      const b = builds.get(trip.route)!;
      if (tripId in b.file.trips) throw new Error(`stop_times.txt is not grouped by trip (${tripId})`);
      calls.sort((x, y) => x[0] - y[0]);
      const start = calls[0][2];
      for (const [, id] of calls) {
        const at = src.prefix + (station.get(id) ?? id);
        if (!boarding.has(at)) boarding.set(at, new Map());
        boarding.get(at)!.set(b.file.id, stops.get(id)?.access ?? 0);
      }
      const shape = index(b.shapeAt, b.file.shapes, trip.shape, () => {
        const pts = (shapes.get(trip.shape) ?? []).map((p) => p[1]);
        return simplify(pts, 2).map(([x, y, d]) => [+x.toFixed(6), +y.toFixed(6), Math.round(d)]);
      });
      const key = `${trip.shape}|${trip.dir}|${trip.head}|${calls.map((c) => `${c[0]}:${c[1]}`).join()}`;
      const measured = (): number[] => {
        let from = 0;
        return calls.map((c) => {
          const s = stops.get(c[1])!;
          const at = snap(b.file.shapes[shape], s.lon, s.lat, from);
          if (src.calendar && at.off > 200) throw new Error(`${s.name} is ${Math.round(at.off)} m from its line`);
          return (from = Math.round(at.d));
        });
      };
      // TTC puts Vaughan Metropolitan Centre at the end of the tail track, 300 m past the platforms.
      const given = (c: Call): number => {
        const d = Math.round(c[3] * (metresPerUnit.get(trip.shape) ?? 1));
        const s = stops.get(c[1]);
        if (!src.prefix || !s) return d;
        const at = snap(b.file.shapes[shape], s.lon, s.lat);
        return Math.abs(at.d - d) > 150 && at.off < 100 ? Math.round(at.d) : d;
      };
      const pattern = index(b.patternAt, b.file.patterns, key, (): Pattern => ({
        shape, dir: trip.dir, head: COMPASS[trip.head] ? `${COMPASS[trip.head]} towards ${stops.get(calls[calls.length - 1][1])!.name}` : trip.head,
        stops: calls.map((c) => src.prefix + (station.get(c[1]) ?? c[1])),
        seqs: calls.map((c) => c[0]),
        dist: src.measure ? measured() : calls.map((c) => given(c)),
      }));
      b.uses[pattern] = (b.uses[pattern] ?? 0) + 1;
      const offsets = calls.map((c) => c[2] - start);
      const profile = index(b.profileAt, b.file.profiles, offsets.join(), () => offsets);
      b.file.trips[tripId] = trip.service === undefined ? [pattern, profile, start] : [pattern, profile, start, trip.service];
    };

    let current = "";
    let calls: Call[] = [];
    await eachRow(zip, "stop_times.txt", (g) => {
      const id = g("trip_id");
      if (id !== current) {
        if (calls.length) finish(current, calls);
        current = id;
        calls = [];
      }
      if (!trips.has(id)) return;
      if (src.calendar && !src.platforms && !station.has(g("stop_id"))) {
        const { name } = stops.get(g("stop_id"))!;
        if (!sameName.has(name)) sameName.set(name, g("stop_id"));
        station.set(g("stop_id"), sameName.get(name)!);
      }
      calls.push([Number(g("stop_sequence")), g("stop_id"), seconds(g("arrival_time")), Number(g("shape_dist_traveled"))]);
    });
    if (calls.length) finish(current, calls);

    for (const [id, r] of routes) {
      const b = builds.get(id)!;
      if (!b.file.patterns.length) continue;
      for (const dir of [0, 1]) {
        let best = -1;
        b.file.patterns.forEach((p, i) => {
          if (p.dir === dir && (best < 0 || b.uses[i] > b.uses[best])) best = i;
        });
        if (best < 0) continue;
        r.lines.push(simplify(b.file.shapes[b.file.patterns[best].shape], 8).map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]));
      }
      network.routes.push(r);
      for (const p of b.file.patterns) {
        for (const sid of p.stops) {
          const s = stops.get(sid.slice(src.prefix.length));
          if (!s) continue;
          let row = stopRows.get(sid);
          if (!row) stopRows.set(sid, (row = [sid, s.name, +s.lon.toFixed(6), +s.lat.toFixed(6), []]));
          if (!row[4].includes(r.id)) row[4].push(r.id);
          if (src.numbered) row[6] = s.number;
        }
      }
      writeFileSync(join(outDir, "routes", `${r.id}.json`), JSON.stringify(b.file));
    }
    for (const [id, by] of boarding) {
      const row = stopRows.get(id);
      const said = new Set(by.values());
      if (row) row[5] = said.size === 1 ? ([...said][0] as Access) : [...by].flatMap(([route, access]) => (access === 1 ? [route] : []));
    }
    console.log(`  ${routes.size} routes, ${trips.size} trips`);
  }

  network.routes.sort((a, b) => a.short.localeCompare(b.short, "en", { numeric: true }));
  writeFileSync(join(outDir, "network.json"), JSON.stringify(network));
  writeFileSync(join(outDir, "stops.json"), JSON.stringify([...stopRows.values()]));
  console.log(`Wrote ${network.routes.length} routes and ${stopRows.size} stops to public/live/${folder}`);
}

/** Where the last good build is served. */
const PUBLISHED = "https://routely-live.sodouglas.workers.dev/live";

/** Copies the files already being served, so one agency's outage can't block a deploy. */
async function reuse(folder: string): Promise<void> {
  const outDir = join(root, "public/live", folder);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "routes"), { recursive: true });
  const copy = async (path: string) => {
    const file = await fetchFile(`${PUBLISHED}/${folder}/${path}`);
    writeFileSync(join(outDir, path), file);
    return file;
  };
  const network = JSON.parse((await copy("network.json")).toString()) as NetworkFile;
  await copy("stops.json");
  for (const r of network.routes) await copy(`routes/${r.id}.json`);
  console.warn(`Reused the published ${folder} schedule from ${network.generated}`);
}

/** The map works without these, so having no schedule at all must not stop a deploy. */
const EXTRA = ["rem", "exo", "translink"];

function leaveOut(folder: string): void {
  const outDir = join(root, "public/live", folder);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "network.json"), JSON.stringify({ generated: new Date().toISOString(), routes: [] } satisfies NetworkFile));
  writeFileSync(join(outDir, "stops.json"), "[]");
  console.warn(`Left ${folder} out: no schedule to download or reuse`);
}

const only = process.argv.slice(2).find((a) => !a.startsWith("-"));
for (const [folder, sources] of [["ttc", TTC], ["stm", STM], ["rem", REM], ["exo", EXO], ["translink", TRANSLINK]] as const) {
  if (only && only !== folder) continue;
  try {
    await build(folder, sources);
  } catch (e) {
    // Anything else is a bug or a changed format, and should stop the build.
    if (!(e instanceof Unreachable)) throw e;
    console.warn(e.message);
    try {
      await reuse(folder);
    } catch (e) {
      if (!(e instanceof Unreachable) || !EXTRA.includes(folder)) throw e;
      console.warn(e.message);
      leaveOut(folder);
    }
  }
}
