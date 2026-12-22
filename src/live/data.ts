import { useEffect, useMemo, useState } from "react";
import type { NetworkFile, RouteFile, Snapshot, StopRow, TripRow, VehicleRow } from "../../shared/liveTypes";
import { buildLive, type Live } from "./motion";

const API: string = (import.meta.env.VITE_LIVE_API || "/api/ttc").replace(/\/$/, "");
const FILES = `${import.meta.env.BASE_URL}live/ttc`;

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

export const loadNetwork = () => file<NetworkFile>("network.json");
export const loadStops = () => file<StopRow[]>("stops.json");
export const loadRoute = (id: string) => file<RouteFile>(`routes/${id}.json`);

export function useLoaded<T>(load: () => Promise<T>): { value: T | null; error: string | null } {
  const [state, setState] = useState<{ value: T | null; error: string | null }>({ value: null, error: null });
  useEffect(() => {
    let live = true;
    load().then(
      (value) => live && setState({ value, error: null }),
      (e: Error) => live && setState({ value: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [load]);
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
}

/** Polls our own API (never TTC) while the tab is visible. `paths` is a space-separated list. */
export function useFeeds(paths: string): Feeds {
  const [feeds, setFeeds] = useState<Feeds>({ data: {}, failing: false });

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
        const res = await fetch(API + path, { signal: abort.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const snap = (await res.json()) as Snapshot<unknown>;
        if (abort.signal.aborted) return;
        setFeeds((f) => ({ data: { ...f.data, [path]: snap }, failing: false }));
        // Ask again just after the next update is due.
        wait = Math.max(10, Math.min(35, snap.t + 34 - Date.now() / 1000));
      } catch {
        if (abort.signal.aborted) return;
        setFeeds((f) => ({ ...f, failing: true }));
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

/** Every running trip on the given routes, positioned. `ids` is a space-separated list. */
export function useLives(ids: string, feeds: Feeds): { lives: Map<string, Live[]>; ready: boolean } {
  const [files, setFiles] = useState<Record<string, RouteFile>>({});
  useEffect(() => {
    let live = true;
    for (const id of ids.split(" ").filter(Boolean)) {
      loadRoute(id).then(
        (f) => live && setFiles((all) => (all[id] ? all : { ...all, [id]: f })),
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [ids]);

  return useMemo(() => {
    const lives = new Map<string, Live[]>();
    const vehicles = feeds.data["/vehicles"] as Snapshot<VehicleRow> | undefined;
    const fixes = new Map(vehicles?.rows.map((r) => [r[2], r]));
    const list = ids.split(" ").filter(Boolean);
    for (const id of list) {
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
  }, [ids, files, feeds]);
}
