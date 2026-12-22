/** Turns the schedule's platforms into the stations riders know. No DOM, no map. */
import type { StopRow } from "../../shared/liveTypes";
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
export const headed = (v: Live) => v.pattern.head.split(" towards ").pop()!.replace(/ Station$/, "");

const mean = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;

export function toPlaces(stops: StopRow[], isTrain: (route: string) => boolean): { list: Place[]; byStop: Map<string, Place> } {
  const list: Place[] = [];
  const byStop = new Map<string, Place>();
  const groups = new Map<string, StopRow[][]>();

  for (const s of stops) {
    const [id, name, lon, lat, routes] = s;
    if (!routes.some(isTrain)) {
      const place: Place = { id, name, lon, lat, routes, platforms: [id], station: false, dots: [[lon, lat]] };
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
        dots,
      };
      stations.push(place);
      for (const r of rows) byStop.set(r[0], place);
    }
  }
  // Stations first, so searching a name finds the station before the bus stops outside it.
  return { list: [...stations, ...list], byStop };
}
