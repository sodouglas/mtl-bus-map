/** Turns the schedule's platforms into the stations riders know. No DOM, no map. */
import type { NetworkRoute, StopRow } from "../../shared/liveTypes";
import type { City } from "./cities";
import { metres, type Live } from "./motion";

/** A stop, or a whole station with every platform and line merged into it. */
export interface Place {
  id: string;
  name: string;
  lon: number;
  lat: number;
  routes: string[];
  /** Every stop id it covers. Trips refer to these, never to the merged place. */
  platforms: string[];
  station: boolean;
  /** The station a street stop belongs to, when its name says so and it is close by. */
  part: Place | null;
  /** Its name without the station's, for when that is already on the map. Can be empty. */
  short: string;
  /** Routes at the street stops that belong to this station. */
  outside: string[];
  /** The routes a wheelchair can and can't board here, as the agency says. Those it says nothing about are in neither. */
  stepFree: { yes: string[]; no: string[] };
  /** What the agency's elevator status calls it. */
  number?: string;
  /** Where to draw it: one dot per line, since an interchange's lines can be a block apart. */
  dots: [number, number][];
}

/** Same name but further apart than this is two different stations. */
const ONE_STATION = 500;

/** TTC names the two halves of this interchange separately. Riders and signs don't. */
const ONE_NAME: Record<string, string> = { Bloor: "Bloor-Yonge", Yonge: "Bloor-Yonge" };

/** "York University Station - Northbound Platform" → "York University" */
export const stationName = (name: string) => name.replace(/ - .*Platform.*$/i, "").replace(/ Station$/i, "");

/** "East - 504 King towards Broadview Station" → where it goes, without repeating the route. */
/** What a stop's sign says above the destination: "West - 94A Wellesley towards Ossington Station" is 94A, West. */
export function signOf(head: string): { number: string | null; way: string | null } {
  const [, way, number] = /^(North|South|East|West|Nord|Sud|Est|Ouest)\b(?: - (\d+[A-Z]?)\b)?/i.exec(head) ?? [];
  return { number: number ?? null, way: way ? WAYS[way[0].toUpperCase()] : null };
}

/** By first letter. STM's schedule has a few directions in French, and TTC's a few in capitals. */
const WAYS: Record<string, string> = { N: "North", S: "South", E: "East", W: "West", O: "West" };

/**
 * A bus or streetcar's number with one letter more: its branch in Toronto (100B), or its direction in Montréal,
 * where routes have no branches (165N). West is W, because 24O would read as 240.
 */
export function lettered(city: Pick<City, "bound">, route: Pick<NetworkRoute, "short" | "mode">, head: string | undefined): string {
  if (route.mode === "subway" || !head) return route.short;
  const { number, way } = signOf(head);
  return city.bound ? (number ?? route.short) : route.short + (way?.[0] ?? "");
}

export const headed = (v: { pattern: Pick<Live["pattern"], "head"> }) => v.pattern.head.split(/ towards | destination /i).pop()!.replace(/ Station$/, "");

/** The REM's branches share most stations, so a list of lines shows them as one: line A. */
export function asSigned(routes: NetworkRoute[]): NetworkRoute[] {
  const rem = routes.find((r) => r.id.startsWith("R"));
  return routes.flatMap((r) => (r === rem ? { ...r, short: "A" } : r.id.startsWith("R") ? [] : r));
}

/** Street stops further from the station than this keep their own name. */
const BESIDE = 350;

/** Other names street stops use for a station. */
const ALSO: Record<string, string[]> = { "Bloor-Yonge": ["Bloor", "Yonge"], "Main St": ["Main Street"],
  // Vancouver
  "Brentwood Town Centre": ["Brentwood"], "Joyce-Collingwood": ["Joyce"], "Lake City Way": ["Lake City"], "Langara-49th Avenue": ["Langara-49th"], "Lougheed Town Centre": ["Lougheed"],
  "Oakridge-41st Avenue": ["Oakridge-41st Ave"], "Production Way-University": ["Production Way", "Production"], "Scott Road": ["Scott Rd"], "Sperling-Burnaby Lake": ["Sperling"],
};

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "").replace(/[–—]/g, "-").toLowerCase();

/**
 * What is left of a stop's name once its station is taken out, or null if it doesn't name one.
 * "College St at Queens Park (Queen's Park Station)" → "College St at Queens Park"
 * "Station McGill (De Maisonneuve / University)" → "De Maisonneuve / University"
 */
export function withoutStation(stop: string, station: string): string | null {
  for (const phrase of [`${station} Station`, `Station ${station}`]) {
    // Every form drops the same characters, so walk the original to find where the phrase sits.
    for (let i = 0; i <= stop.length - 1; i++) {
      if (i > 0 && /[\p{L}\d]/u.test(stop[i - 1])) continue;
      let end = i;
      while (end < stop.length && plain(stop.slice(i, end)).length < plain(phrase).length) end++;
      if (plain(stop.slice(i, end)) !== plain(phrase) || /[\p{L}\d]/u.test(stop[end] ?? "")) continue;
      const rest = `${stop.slice(0, i)} ${stop.slice(end)}`.replace(/\(\s*\)?\s*$/, "").replace(/\(\s*\)/, "").replace(/\s+/g, " ").trim();
      return rest.replace(/^(at|[-–/@])\s+/i, "").replace(/^\((.*)\)$/, "$1").replace(/\s+[-–/]$/, "").trim();
    }
  }
  return null;
}

/** Ties each street stop to the station its name mentions. */
function attach(stations: Place[], stops: Place[]): void {
  for (const s of stops) {
    // Longest name first, so "Sheppard West" wins over "Sheppard".
    const near = stations.filter((p) => p.dots.some(([lon, lat]) => metres(lon, lat, s.lon, s.lat) < BESIDE)).sort((a, b) => b.name.length - a.name.length);
    for (const p of near) {
      const names = [p.name, ...(ALSO[p.name] ?? [])];
      const short = names.map((n) => withoutStation(s.name, n)).find((n) => n !== null);
      if (short === undefined || short === null) continue;
      s.part = p;
      s.short = short;
      p.outside.push(...s.routes.filter((r) => !p.outside.includes(r)));
      break;
    }
  }
}

/** The two sides of a street often share a name. True for all but the first of each such pair. */
export function repeats(list: Place[]): Set<string> {
  const first = new Map<string, Place[]>();
  const again = new Set<string>();
  for (const p of list) {
    const key = p.name.replace(/ (North|South|East|West) Side$/, "");
    const same = first.get(key) ?? [];
    if (same.some((o) => metres(o.lon, o.lat, p.lon, p.lat) < 120)) again.add(p.id);
    else first.set(key, [...same, p]);
  }
  return again;
}

const mean = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;

/** Not saying is never the same as yes, and one platform that can't be reached is enough for a no. */
function stepFree(rows: StopRow[]): Place["stepFree"] {
  const no = new Set<string>();
  const yes = new Set<string>();
  for (const [, , , , routes, access] of rows) {
    for (const r of routes) {
      if (access === 1 || (Array.isArray(access) && access.includes(r))) yes.add(r);
      else if (access) no.add(r);
    }
  }
  return { yes: [...yes].filter((r) => !no.has(r)), no: [...no] };
}

export function toPlaces(stops: StopRow[], isTrain: (route: string) => boolean): { list: Place[]; byStop: Map<string, Place> } {
  const list: Place[] = [];
  const byStop = new Map<string, Place>();
  const groups = new Map<string, StopRow[][]>();

  for (const s of stops) {
    const [id, given, lon, lat, routes] = s;
    // TTC cuts some names short, just before the closing bracket.
    const name = given.includes("(") && !given.includes(")") ? `${given})` : given;
    if (!routes.some(isTrain)) {
      const place: Place = { id, name, lon, lat, routes, platforms: [id], station: false, part: null, short: name, outside: [], stepFree: stepFree([s]), dots: [[lon, lat]] };
      list.push(place);
      byStop.set(id, place);
      continue;
    }
    const key = ONE_NAME[stationName(name)] ?? stationName(name);
    const same = groups.get(key) ?? [];
    const near = same.find(([first]) => metres(first[2], first[3], lon, lat) < ONE_STATION);
    if (near) near.push(s);
    else same.push([s]);
    groups.set(key, same);
  }

  const stations: Place[] = [];
  for (const [name, same] of groups) {
    for (const rows of same) {
      const byLine = new Map<string, StopRow[]>();
      for (const r of rows) byLine.set(r[4].join(), [...(byLine.get(r[4].join()) ?? []), r]);
      const dots = [...byLine.values()].map((p): [number, number] => [mean(p.map((r) => r[2])), mean(p.map((r) => r[3]))]);
      const place: Place = {
        id: rows[0][0],
        name,
        // On one of its lines, not halfway between them where there is no platform.
        lon: dots[0][0],
        lat: dots[0][1],
        routes: [...new Set(rows.flatMap((r) => r[4]))].sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
        platforms: rows.map((r) => r[0]),
        station: true,
        part: null,
        short: name,
        outside: [],
        stepFree: stepFree(rows),
        number: rows.find((r) => r[6])?.[6],
        dots,
      };
      stations.push(place);
      for (const r of rows) byStop.set(r[0], place);
    }
  }
  attach(stations, list);
  // Stations first, so searching a name finds the station before the bus stops outside it.
  return { list: [...stations, ...list], byStop };
}

/** "Southbound Howe St @ Davie St" → "Howe St @ Davie St", for a vehicle whose direction is already known. */
export const withoutWay = (name: string) => name.replace(/^(North|South|East|West)bound /, "");

/** A stop's name without the side of the street, for when the direction of travel says it. */
export const cornerOf = (p: Pick<Place, "name">) => withoutWay(p.name.replace(/ (North|South|East|West) Side$/, ""));

/** The same for every stop at one corner, whichever street its name puts first. */
export const cornerKey = (p: Pick<Place, "name">) => cornerOf(p).split(/ at | @ | \/ /).sort().join(" ");
