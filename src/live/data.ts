import { useEffect, useMemo, useState } from "react";
import type { NetworkFile, RouteFile, ShapePoint, Snapshot, StopRow, TripRow, VehicleRow } from "../../shared/liveTypes";
import { arrivalsAt, type Arrivals } from "./arrivals";
import { isLive, type City } from "./cities";
import { buildLive, type Live } from "./motion";
import { scheduledLives } from "./schedule";
import type { Place } from "./stations";

/** The setting names TTC's path. STM's sits beside it. */
const API: string = (import.meta.env.VITE_LIVE_API || "/api/ttc").replace(/\/ttc\/?$/, "");
const FILES = `${import.meta.env.BASE_URL}live`;

export const ALERTS = "/alerts";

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

export const loadNetwork = async (city: City): Promise<NetworkFile> => {
  const network = await file<NetworkFile>(`${city.files}/network.json`);
  return { ...network, routes: network.routes.map((r) => ({ ...r, color: city.signs?.[r.color.toLowerCase()] ?? r.color, night: !!city.signs && /^3\d\d$/.test(r.short) })) };
};
export const loadStops = (city: City) => file<StopRow[]>(`${city.files}/stops.json`);
const loadRoute = (city: City, id: string) => file<RouteFile>(`${city.files}/routes/${id}.json`);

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
  data: Record<string, Snapshot<unknown>>;
  failing: boolean;
  /** The server has no key for this agency, so nothing live is coming. */
  missing: boolean;
}

/** Polls our own API (never the agency) while the tab is visible. `paths` is a space-separated list. */
export function useFeeds(city: City, paths: string): Feeds {
  const [feeds, setFeeds] = useState<Feeds>({ data: {}, failing: false, missing: false });

  useEffect(() => {
    const abort = new AbortController();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const waiting = new Set<string>();

    const poll = async (path: string) => {
      if (document.hidden) {
        waiting.add(path);
        return;
      }
      let wait = 20;
      try {
        const res = await fetch(`${API}/${city.files}${path}`, { signal: abort.signal });
        if (res.status === 501) {
          setFeeds((f) => ({ ...f, missing: true }));
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const snap = (await res.json()) as Snapshot<unknown>;
        if (abort.signal.aborted) return;
        setFeeds((f) => ({ ...f, data: { ...f.data, [path]: snap }, failing: path === ALERTS ? f.failing : false }));
        // Ask again just after the next update is due.
        wait = path === ALERTS ? 60 : snap.rows.length ? Math.max(10, Math.min(35, snap.t + 34 - Date.now() / 1000)) : 10;
      } catch {
        if (abort.signal.aborted) return;
        // Alerts are an extra. Without them the map is still live.
        if (path !== ALERTS) setFeeds((f) => ({ ...f, failing: true }));
      }
      const id = setTimeout(() => {
        timers.delete(id);
        void poll(path);
      }, wait * 1000);
      timers.add(id);
    };

    const resume = () => {
      if (document.hidden) return;
      const due = [...waiting];
      waiting.clear();
      due.forEach((p) => void poll(p));
    };
    document.addEventListener("visibilitychange", resume);
    for (const p of paths.split(" ").filter(Boolean)) void poll(p);
    return () => {
      abort.abort();
      timers.forEach(clearTimeout);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [city, paths]);

  return feeds;
}

/** The paths some trips take, each once, for vehicles whose route isn't open. Leaves out trips the schedule doesn't know. */
export async function tripPaths(city: City, route: string, running: string[]): Promise<ShapePoint[][]> {
  const { trips, patterns, shapes } = await loadRoute(city, route);
  return [...new Set(running.flatMap((trip) => patterns[trips[trip]?.[0]]?.shape ?? []))].map((shape) => shapes[shape]);
}

/** One reading of what is coming to a stop, for its label on the map. Busy terminals only get their first few routes. */
export async function arrivals(city: City, place: Place, now: number): Promise<Arrivals[]> {
  const lives = await Promise.all(
    place.routes.slice(0, 6).map(async (id): Promise<[string, Live[]]> => {
      const routeFile = await loadRoute(city, id);
      if (!isLive(city, id)) return [id, scheduledLives(routeFile, now)];
      const res = await fetch(`${API}/${city.files}${id.startsWith("S") ? "/subway" : `/route/${id}`}`);
      if (!res.ok) return [id, []];
      const trips = (await res.json()) as Snapshot<TripRow>;
      return [id, trips.rows.flatMap(([trip, route, vehicle, calls]) => (route === id ? (buildLive(routeFile, trip, vehicle, calls, null, trips.t) ?? []) : []))];
    }),
  );
  return arrivalsAt(place, lives, now);
}

/**
 * Every running trip on the given routes, positioned. `ids` is a space-separated list.
 * `now` only matters without a live feed, where it is read twice a minute.
 */
export function useLives(city: City, ids: string, feeds: Feeds, now: number): { lives: Map<string, Live[]>; ready: boolean } {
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

  const tick = ids.split(" ").every((id) => !id || isLive(city, id)) ? 0 : Math.floor(now / 30) * 30;
  return useMemo(() => {
    const lives = new Map<string, Live[]>();
    const vehicles = feeds.data["/vehicles"] as Snapshot<VehicleRow> | undefined;
    const fixes = new Map(vehicles?.rows.map((r) => [r[2], r]));
    const list = ids.split(" ").filter(Boolean);
    for (const id of list) {
      if (!isLive(city, id)) {
        if (files[id]) lives.set(id, scheduledLives(files[id], tick));
        continue;
      }
      const all = id.startsWith("S") ? "/subway" : `/route/${id}`;
      const trips = feeds.data[all] as Snapshot<TripRow> | undefined;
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
    return { lives, ready: list.every((id) => lives.has(id)) };
  }, [city, ids, files, feeds, tick]);
}
