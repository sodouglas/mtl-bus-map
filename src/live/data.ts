import { useEffect, useMemo, useState } from "react";
import type { NetworkFile, RouteFile, ShapePoint, Snapshot, StopRow, TripRow, VehicleRow } from "../../shared/liveTypes";
import { arrivalsAt, type Arrivals } from "./arrivals";
import { agencyOf, feedOf, isLive, type AgencyId, type City } from "./cities";
import { buildLive, type Live } from "./motion";
import { scheduledLives } from "./schedule";
import type { Place } from "./stations";

/** The setting names TTC's path. The other agencies' sit beside it. */
const API: string = (import.meta.env.VITE_LIVE_API || "/api/ttc").replace(/\/ttc\/?$/, "");
const FILES = `${import.meta.env.BASE_URL}live`;

const isAlerts = (path: string) => path.endsWith("/alerts");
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
  return { ...networks[0], routes: networks.flatMap((n) => n.routes).map((r) => ({ ...r, color: city.signs?.[r.color.toLowerCase()] ?? r.color, night: !!city.signs && /^3\d\d$/.test(r.short) })) };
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

  useEffect(() => {
    const abort = new AbortController();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const waiting = new Set<string>();

    const poll = async (path: string) => {
      const agency = ownerOf(path);
      if (document.hidden) {
        waiting.add(path);
        return;
      }
      let wait = 20;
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
        wait = isAlerts(path) ? 60 : snap.rows.length ? Math.max(10, Math.min(35, snap.t + 34 - Date.now() / 1000)) : 10;
      } catch {
        if (abort.signal.aborted) return;
        // Alerts are an extra. Without them the map is still live.
        if (!isAlerts(path)) setFeeds((f) => ({ ...f, failing: including(f.failing, agency) }));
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
  }, [paths]);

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
      const res = await fetch(`${API}${feedOf(city, id)}`);
      if (!res.ok) return [id, isLive(city, id, [agencyOf(city, id).id]) ? [] : scheduledLives(routeFile, now)];
      const trips = (await res.json()) as Snapshot<TripRow>;
      return [id, trips.rows.flatMap(([trip, route, vehicle, calls]) => (route === id ? (buildLive(routeFile, trip, vehicle, calls, null, trips.t) ?? []) : []))];
    }),
  );
  return arrivalsAt(place, lives, now);
}

/**
 * Every running trip on the given routes, positioned. `ids` and `down` are space-separated lists.
 * `now` only matters without a live feed, where it is read twice a minute.
 */
export function useLives(city: City, ids: string, feeds: Feeds, down: string, now: number): { lives: Map<string, Live[]>; ready: boolean; heads: Map<string, (string | undefined)[]> } {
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

  const tick = ids.split(" ").every((id) => !id || isLive(city, id, down.split(" ") as AgencyId[])) ? 0 : Math.floor(now / 30) * 30;
  return useMemo(() => {
    const lives = new Map<string, Live[]>();
    const fixes = new Map(city.agencies.flatMap((a) => (feeds.data[`/${a.id}/vehicles`] as Snapshot<VehicleRow> | undefined)?.rows.map((r): [string, VehicleRow] => [r[2], r]) ?? []));
    const list = ids.split(" ").filter(Boolean);
    // Where each direction goes, for when nothing is running that way.
    const heads = new Map(Object.entries(files).map(([id, f]) => [id, [0, 1].map((dir) => f.patterns.find((p) => p.dir === dir)?.head)]));
    for (const id of list) {
      if (!isLive(city, id, down.split(" ") as AgencyId[])) {
        if (files[id]) lives.set(id, scheduledLives(files[id], tick));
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
  }, [city, ids, files, feeds, down, tick]);
}
