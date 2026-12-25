import { useEffect, useMemo, useRef, useState } from "react";
import type { NetworkFile, RouteFile, ShapePoint, Snapshot, StopRow, TripRow, VehicleRow } from "../../shared/liveTypes";
import { arrivalsAt, type Arrivals } from "./arrivals";
import { agencyOf, feedOf, hasTimetable, isLive, isNight, type AgencyId, type City } from "./cities";
import { buildLive, type Bound, type Live } from "./motion";
import { mixedLives, scheduledLives } from "./schedule";
import type { Place } from "./stations";

/** The setting names TTC's path. The other agencies' sit beside it. */
const API: string = (import.meta.env.VITE_LIVE_API || "/api/ttc").replace(/\/ttc\/?$/, "");
const FILES = `${import.meta.env.BASE_URL}live`;

/** Extras: the map is live without them, and they change slowly. */
const isAlerts = (path: string) => path.endsWith("/alerts") || path.endsWith("/lifts");
const ownerOf = (path: string) => path.split("/")[1] as AgencyId;

const cache = new Map<string, Promise<unknown>>();
function file<T>(path: string): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetch(`${FILES}/${path}`).then((r) => {
      // Vite answers unknown paths with index.html, so check the type too.
      if (!r.ok || !r.headers.get("content-type")?.includes("json")) throw new Error(`${path} is missing. Run "npm run process-live".`);
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}

/** One file from each agency. Only the city's main agency is needed for the map to work. */
const fromEach = <T,>(city: City, name: string, none: T): Promise<T[]> =>
  Promise.all(city.agencies.map((a, i) => (i ? file<T>(`${a.id}/${name}`).catch(() => none) : file<T>(`${a.id}/${name}`))));

export const loadNetwork = async (city: City): Promise<NetworkFile> => {
  const networks = await fromEach<NetworkFile>(city, "network.json", { generated: "", routes: [] });
  return { ...networks[0], routes: networks.flatMap((n) => n.routes).map((r) => ({ ...r, color: city.signs?.[r.color.toLowerCase()] ?? r.color, night: !!city.nightSigns && isNight(city, r.short) })) };
};
export const loadStops = async (city: City) => (await fromEach<StopRow[]>(city, "stops.json", [])).flat();
const loadRoute = (city: City, id: string) => file<RouteFile>(`${agencyOf(city, id).id}/routes/${id}.json`);

export function useLoaded<T>(load: (city: City) => Promise<T>, city: City): { value: T | null; error: string | null } {
  const [state, setState] = useState<{ value: T | null; error: string | null }>({ value: null, error: null });
  useEffect(() => {
    let live = true;
    load(city).then(
      (value) => live && setState({ value, error: null }),
      (e: Error) => live && setState({ value: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [load, city]);
  return state;
}

/** Current unix time, ticking once a second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export interface Feeds {
  /** By path, such as "/stm/vehicles". */
  data: Record<string, Snapshot<unknown>>;
  /** Agencies whose last answer was an error. */
  failing: AgencyId[];
  /** Agencies the server has no key for, so nothing live is coming. */
  missing: AgencyId[];
}

const without = (list: AgencyId[], id: AgencyId) => (list.includes(id) ? list.filter((x) => x !== id) : list);
const including = (list: AgencyId[], id: AgencyId) => (list.includes(id) ? list : [...list, id]);

/** Polls our own API (never the agency) while the tab is visible. `paths` is a space-separated list. */
export function useFeeds(paths: string): Feeds {
  const [feeds, setFeeds] = useState<Feeds>({ data: {}, failing: [], missing: [] });
  /** When to ask for each path again. Someone moving gets new routes often, and that must not ask for all the others again. */
  const due = useRef(new Map<string, number>());

  useEffect(() => {
    const next = due.current;
    const abort = new AbortController();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const waiting = new Set<string>();

    const poll = async (path: string) => {
      const agency = ownerOf(path);
      if (document.hidden) {
        waiting.add(path);
        return;
      }
      // Elevators are read every five minutes, so asking more often only spends the free plan's requests.
      const slow = path.endsWith("/lifts") ? 300 : 60;
      let wait = path.endsWith("/lifts") ? 60 : 20;
      try {
        const res = await fetch(`${API}${path}`, { signal: abort.signal });
        if (res.status === 501) {
          setFeeds((f) => ({ ...f, missing: including(f.missing, agency) }));
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const snap = (await res.json()) as Snapshot<unknown>;
        if (abort.signal.aborted) return;
        setFeeds((f) => ({ ...f, data: { ...f.data, [path]: snap }, failing: isAlerts(path) ? f.failing : without(f.failing, agency) }));
        // Ask again just after the next update is due.
        wait = isAlerts(path) ? slow : snap.rows.length ? Math.max(10, Math.min(35, snap.t + 34 - Date.now() / 1000)) : 10;
      } catch {
        if (abort.signal.aborted) return;
        // Alerts are an extra. Without them the map is still live.
        if (!isAlerts(path)) setFeeds((f) => ({ ...f, failing: including(f.failing, agency) }));
      }
      next.set(path, Date.now() + wait * 1000);
      later(path);
    };
    const later = (path: string) => {
      const id = setTimeout(() => {
        timers.delete(id);
        void poll(path);
      }, Math.max(0, (next.get(path) ?? 0) - Date.now()));
      timers.add(id);
    };

    const resume = () => {
      if (document.hidden) return;
      const late = [...waiting];
      waiting.clear();
      late.forEach((p) => void poll(p));
    };
    document.addEventListener("visibilitychange", resume);
    for (const p of paths.split(" ").filter(Boolean)) later(p);
    return () => {
      abort.abort();
      timers.forEach(clearTimeout);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [paths]);

  return feeds;
}

/** The paths some trips take, each once, for vehicles whose route isn't open. Leaves out trips the schedule doesn't know. */
export async function tripPaths(city: City, route: string, running: string[]): Promise<ShapePoint[][]> {
  const { trips, patterns, shapes } = await loadRoute(city, route);
  return [...new Set(running.flatMap((trip) => patterns[trips[trip]?.[0]]?.shape ?? []))].map((shape) => shapes[shape]);
}

/** Looks up where a trip on this route is bound, for vehicles whose route isn't open. */
export async function tripHeads(city: City, route: string): Promise<(trip: string) => Bound | undefined> {
  const { trips, patterns, shapes } = await loadRoute(city, route);
  return (trip) => {
    const p = patterns[trips[trip]?.[0]];
    return p && { head: p.head, shape: shapes[p.shape] };
  };
}

/** One reading of what is coming to a stop, for its label on the map. Busy terminals only get their first few routes. */
export async function arrivals(city: City, place: Place, now: number): Promise<Arrivals[]> {
  const lives = await Promise.all(
    place.routes.slice(0, 6).map(async (id): Promise<[string, Live[]]> => {
      const routeFile = await loadRoute(city, id);
      if (!isLive(city, id)) return [id, scheduledLives(routeFile, now)];
      if (hasTimetable(city, id)) {
        const rows = async <T,>(path: string) => fetch(`${API}${path}`).then(async (r) => (r.ok ? ((await r.json()) as Snapshot<T>).rows : []), (): T[] => []);
        const [predicted, vehicles] = await Promise.all([rows<TripRow>(feedOf(city, id)), rows<VehicleRow>(`/${agencyOf(city, id).id}/vehicles`)]);
        return [id, mixedLives(routeFile, predicted, vehicles, now)];
      }
      const res = await fetch(`${API}${feedOf(city, id)}`);
      if (!res.ok) return [id, []];
      const trips = (await res.json()) as Snapshot<TripRow>;
      return [id, trips.rows.flatMap(([trip, route, vehicle, calls]) => (route === id ? (buildLive(routeFile, trip, vehicle, calls, null, trips.t) ?? []) : []))];
    }),
  );
  return arrivalsAt(place, lives, now);
}

/**
 * Every running trip on the given routes, positioned. `ids` is a space-separated list.
 * `now` only matters where there is a timetable. It is read twice a minute.
 */
export function useLives(city: City, ids: string, feeds: Feeds, now: number): { lives: Map<string, Live[]>; ready: boolean; heads: Map<string, (string | undefined)[]> } {
  const [files, setFiles] = useState<Record<string, RouteFile>>({});
  useEffect(() => {
    let live = true;
    for (const id of ids.split(" ").filter(Boolean)) {
      loadRoute(city, id).then(
        (f) => live && setFiles((all) => (all[id] ? all : { ...all, [id]: f })),
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [city, ids]);

  const tick = ids.split(" ").every((id) => !id || !hasTimetable(city, id)) ? 0 : Math.floor(now / 30) * 30;
  return useMemo(() => {
    const lives = new Map<string, Live[]>();
    const fixes = new Map(city.agencies.flatMap((a) => (feeds.data[`/${a.id}/vehicles`] as Snapshot<VehicleRow> | undefined)?.rows.map((r): [string, VehicleRow] => [r[2], r]) ?? []));
    const list = ids.split(" ").filter(Boolean);
    // Where each direction goes, for when nothing is running that way.
    const heads = new Map(Object.entries(files).map(([id, f]) => [id, [0, 1].map((dir) => f.patterns.find((p) => p.dir === dir)?.head)]));
    for (const id of list) {
      if (hasTimetable(city, id)) {
        const predicted = isLive(city, id) ? (feeds.data[feedOf(city, id)] as Snapshot<TripRow> | undefined) : undefined;
        const placed = feeds.data[`/${agencyOf(city, id).id}/vehicles`] as Snapshot<VehicleRow> | undefined;
        if (files[id]) lives.set(id, isLive(city, id) ? mixedLives(files[id], predicted?.rows ?? [], placed?.rows ?? [], tick, predicted?.t) : scheduledLives(files[id], tick));
        continue;
      }
      const trips = feeds.data[feedOf(city, id)] as Snapshot<TripRow> | undefined;
      const routeFile = files[id];
      if (!trips || !routeFile) continue;
      const out: Live[] = [];
      for (const [trip, route, vehicle, calls] of trips.rows) {
        if (route !== id) continue;
        const r = fixes.get(trip);
        const v = buildLive(routeFile, trip, vehicle, calls, r ? { lon: r[3], lat: r[4], t: r[6], seq: r[7] } : null, trips.t);
        if (v) out.push(v);
      }
      lives.set(id, out);
    }
    return { lives, ready: list.every((id) => lives.has(id)), heads };
  }, [city, ids, files, feeds, tick]);
}
