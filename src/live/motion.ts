/** Where a vehicle is, how late it runs, and how far apart vehicles are. No DOM, no map. */
import type { Pattern, Prediction, RouteFile, ShapePoint } from "../../shared/liveTypes";
import { zoned } from "./zone";

const R = 111320;

export function metres(aLon: number, aLat: number, bLon: number, bLat: number): number {
  const kx = R * Math.cos((aLat * Math.PI) / 180);
  return Math.hypot((bLon - aLon) * kx, (bLat - aLat) * R);
}

export interface Place {
  lon: number;
  lat: number;
  /** Degrees clockwise from north. */
  bearing: number;
}

/** Where a trip goes: what its sign says, and its path. */
export interface Bound {
  head: string;
  shape: ShapePoint[];
}

/** Degrees clockwise from north, from one spot to another. */
export function towards(aLon: number, aLat: number, bLon: number, bLat: number): number {
  return ((Math.atan2((bLon - aLon) * Math.cos((aLat * Math.PI) / 180), bLat - aLat) * 180) / Math.PI + 360) % 360;
}

/** Point at `d` metres along a shape. */
export function along(shape: ShapePoint[], d: number): Place {
  let lo = 0;
  let hi = shape.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (shape[mid][2] <= d) lo = mid;
    else hi = mid;
  }
  const a = shape[lo];
  const b = shape[hi];
  const t = b[2] > a[2] ? Math.max(0, Math.min(1, (d - a[2]) / (b[2] - a[2]))) : 0;
  return {
    lon: a[0] + (b[0] - a[0]) * t,
    lat: a[1] + (b[1] - a[1]) * t,
    bearing: towards(a[0], a[1], b[0], b[1]),
  };
}

/**
 * Point at `d` metres along a shape, moved `right` metres to the right of travel. Right is judged over `reach` metres
 * each way, so that nothing jumps sideways where the shape turns a corner.
 */
export function beside(shape: ShapePoint[], d: number, right: number, reach: number): Place {
  const p = along(shape, d);
  if (!right) return p;
  const a = along(shape, d - reach);
  const b = along(shape, d + reach);
  const turn = (towards(a.lon, a.lat, b.lon, b.lat) * Math.PI) / 180;
  return { ...p, lon: p.lon + (Math.cos(turn) * right) / (R * Math.cos((p.lat * Math.PI) / 180)), lat: p.lat - (Math.sin(turn) * right) / R };
}

/**
 * Nearest distance along the shape to a GPS fix, searching only [from, to].
 * The window matters: loops and out-and-back routes pass the same corner twice.
 */
export function snap(shape: ShapePoint[], lon: number, lat: number, from = 0, to = Infinity): { d: number; off: number } {
  const kx = R * Math.cos((lat * Math.PI) / 180);
  let best = { d: from, off: Infinity };
  for (let i = 0; i < shape.length - 1; i++) {
    const [ax, ay, ad] = shape[i];
    const [bx, by, bd] = shape[i + 1];
    if (bd < from || ad > to) continue;
    const dx = (bx - ax) * kx;
    const dy = (by - ay) * R;
    const len2 = dx * dx + dy * dy;
    // Clamp to the window as well as the segment, which may straddle its edge.
    const min = bd > ad ? Math.max(0, (from - ad) / (bd - ad)) : 0;
    const max = bd > ad ? Math.min(1, (to - ad) / (bd - ad)) : 1;
    const t = len2 ? Math.max(min, Math.min(max, ((lon - ax) * kx * dx + (lat - ay) * R * dy) / len2)) : min;
    const off = Math.hypot((lon - ax) * kx - t * dx, (lat - ay) * R - t * dy);
    if (off < best.off) best = { d: ad + (bd - ad) * t, off };
  }
  return best;
}

export interface Fix {
  lon: number;
  lat: number;
  t: number;
  seq: number;
}

/**
 * How far behind (below 0) or ahead of `d` along a shape a spot on the map is. Null when it isn't near this part of the line.
 * Looks both ways only so far, because loops and out-and-back routes pass the same corner twice.
 */
export function apart(shape: ShapePoint[], lon: number, lat: number, d: number): number | null {
  const at = snap(shape, lon, lat, Math.max(0, d - 2000), d + 2000);
  return at.off <= MAX_OFF_ROUTE ? at.d - d : null;
}

const CATCH_UP = 8;

/**
 * What is left, after some seconds, of the metres a vehicle was drawn from where it should be. One that is behind catches up
 * quickly. One that is ahead lets its place come to it, at a walk, because vehicles don't drive backwards.
 */
export const lagLeft = (lag: number, seconds: number): number => (lag < 0 ? lag * Math.exp(-seconds / CATCH_UP) : Math.max(0, lag - 2 * seconds));

/** A trip's expected path through time: [unix time, metres along the shape]. */
export type Knots = [number, number][];

/** GPS further than this from the route (detour, bad fix) is not used for position. */
export const MAX_OFF_ROUTE = 150;

export function buildKnots(pattern: Pattern, profile: number[], shape: ShapePoint[], calls: Prediction[], fix: Fix | null): Knots {
  const at = new Map(pattern.seqs.map((s, i) => [s, i]));
  const knots: Knots = [];

  if (fix) {
    // TTC's stop counter can lag on detours, so also look around the next predicted stop.
    const near = [at.get(fix.seq), at.get(calls[0]?.[0])].filter((i) => i !== undefined);
    const from = near.length ? pattern.dist[Math.max(0, Math.min(...near) - 2)] : 0;
    const to = near.length ? pattern.dist[Math.min(pattern.dist.length - 1, Math.max(...near) + 1)] : Infinity;
    const s = snap(shape, fix.lon, fix.lat, from, to);
    if (s.off <= MAX_OFF_ROUTE) knots.push([fix.t, s.d]);
  }

  for (const [seq, time] of calls) {
    const i = at.get(seq);
    if (i === undefined) continue;
    const d = pattern.dist[i];
    if (!knots.length) {
      // No GPS (subway): it left the previous stop one scheduled run-time earlier.
      if (i > 0) knots.push([time - Math.max(20, profile[i] - profile[i - 1]), pattern.dist[i - 1]]);
      knots.push([time, d]);
      continue;
    }
    const last = knots[knots.length - 1];
    if (time <= last[0] || d < last[1] - 40) continue;
    knots.push([time, Math.max(d, last[1])]);
  }
  return knots;
}

export function distanceAt(knots: Knots, now: number): number {
  if (now <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [t1, d1] = knots[i];
    if (now > t1) continue;
    const [t0, d0] = knots[i - 1];
    return d0 + ((d1 - d0) * (now - t0)) / (t1 - t0);
  }
  return knots[knots.length - 1][1];
}

/** Seconds after local midnight in the open city. */
export function secondsOfDay(unix: number): number {
  const p = clock.formatToParts(unix * 1000);
  const n = (type: string) => Number(p.find((x) => x.type === type)!.value);
  return n("hour") * 3600 + n("minute") * 60 + n("second");
}
const clock = zoned("en-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** Seconds late (negative = early). Handles trips that run past midnight. */
export function lateness(predicted: number, scheduled: number): number {
  const diff = secondsOfDay(predicted) - scheduled;
  return ((((diff + 43200) % 86400) + 86400) % 86400) - 43200;
}

export type Status = "early" | "ontime" | "late";

/** STM's own standard: 1 minute early to 3 minutes late counts as on time. */
export function statusOf(late: number): Status {
  return late < -60 ? "early" : late > 180 ? "late" : "ontime";
}

export interface Live {
  trip: string;
  vehicle: string;
  pattern: Pattern;
  shape: ShapePoint[];
  knots: Knots;
  /** Predictions by stop sequence. */
  calls: Prediction[];
  profile: number[];
  start: number;
  /** When its GPS was read; null when the position is inferred from predictions. */
  gpsAt: number | null;
  /** It has GPS, but too far from the route to place it (detour, or not there yet). */
  offRoute: boolean;
  /** False while it waits at its first stop. */
  started: boolean;
  late: number;
  /** From the timetable, not a live feed: never present it as live. */
  scheduled?: boolean;
}

/** A GPS report older than this, in seconds, no longer counts as live. The bottom bar calls the feed interrupted at the same age. */
export const STALE_AFTER = 120;

/** Whether its position comes from a recent GPS report, not from predictions or the timetable. */
export function hasFreshGps(v: Pick<Live, "gpsAt">, now: number): boolean {
  return v.gpsAt !== null && now - v.gpsAt <= STALE_AFTER;
}

/** Where a vehicle's position comes from: recent GPS, live arrival times (or GPS that has gone old), or only the timetable. */
export type Basis = "live" | "predicted" | "scheduled";

export const basisOf = (v: Pick<Live, "gpsAt" | "scheduled">, now: number): Basis => (v.scheduled ? "scheduled" : hasFreshGps(v, now) ? "live" : "predicted");

const FINISHED_AFTER = 120;

export function buildLive(file: RouteFile, trip: string, vehicle: string, calls: Prediction[], fix: Fix | null, now: number): Live | null {
  const entry = file.trips[trip];
  if (!entry) return null;
  const pattern = file.patterns[entry[0]];
  const profile = file.profiles[entry[1]];
  const shape = file.shapes[pattern.shape];
  if (shape.length < 2) return null;
  // TTC keeps finished trips in the feed for a while.
  if (!calls.length || calls[calls.length - 1][1] < now - FINISHED_AFTER) return null;
  const knots = buildKnots(pattern, profile, shape, calls, fix);
  if (!knots.length) return null;
  const next = calls.find((c) => c[1] > now) ?? calls[calls.length - 1];
  const i = pattern.seqs.indexOf(next[0]);
  if (i < 0) return null;
  const onRoute = fix !== null && knots[0][0] === fix.t;
  return {
    trip, vehicle, pattern, shape, knots, calls, profile,
    start: entry[2],
    gpsAt: onRoute ? fix.t : null,
    offRoute: fix !== null && !onRoute,
    started: !(i === 0 && next[1] > now),
    late: lateness(next[1], entry[2] + profile[i]),
  };
}

/** Predicted time at a stop, or null if this trip doesn't (or no longer) serve it. */
export function timeAt(v: Live, stop: string, now: number): number | null {
  for (const [seq, time] of v.calls) {
    if (time < now - 15) continue;
    const i = v.pattern.seqs.indexOf(seq);
    if (i >= 0 && v.pattern.stops[i] === stop) return time;
  }
  return null;
}

/** The stretch between two stops that a vehicle is on, `at` metres along its route. */
export function between(v: Live, at: number): { next: number; progress: number; left: number } {
  const { dist } = v.pattern;
  const found = dist.findIndex((d) => d > at + 5);
  const next = found < 0 ? dist.length - 1 : found;
  const from = dist[Math.max(0, next - 1)];
  const left = Math.max(0, dist[next] - at);
  return { next, progress: dist[next] > from ? Math.min(1, Math.max(0, (at - from) / (dist[next] - from))) : 1, left };
}

export interface Gap {
  ahead: Live;
  behind: Live;
  /** Seconds between them, measured at the first stop both still have to reach. */
  actual: number;
  /** Typical scheduled spacing at that stop. */
  scheduled: number;
  kind: "bunched" | "long" | "normal";
}

export function classifyGap(actual: number, scheduled: number): Gap["kind"] {
  if (actual < Math.max(90, scheduled * 0.35)) return "bunched";
  if (actual > scheduled * 1.75 && actual > scheduled + 240) return "long";
  return "normal";
}

/**
 * Median scheduled spacing at a stop. Not the difference between two specific
 * trips: once a very late vehicle is overtaken, that number means nothing.
 */
function headway(vehicles: Live[], stop: string): number {
  const times = vehicles
    .flatMap((v) => {
      const i = v.pattern.stops.indexOf(stop);
      return i < 0 ? [] : [v.start + v.profile[i]];
    })
    .sort((a, b) => a - b);
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  return gaps[gaps.length >> 1] ?? 0;
}

/**
 * Gaps between consecutive vehicles in one direction, furthest along first.
 * Compared at a shared stop, because branches of a route have different shapes.
 */
export function findGaps(vehicles: Live[], now: number): Gap[] {
  const gaps: Gap[] = [];
  for (const behind of vehicles) {
    let best: Gap | null = null;
    let at = "";
    for (const ahead of vehicles) {
      if (ahead === behind) continue;
      const shared = ahead.calls.find(([seq, time]) => {
        if (time < now) return false;
        const stop = ahead.pattern.stops[ahead.pattern.seqs.indexOf(seq)];
        return stop !== undefined && timeAt(behind, stop, now) !== null;
      });
      if (!shared) continue;
      const ai = ahead.pattern.seqs.indexOf(shared[0]);
      const stop = ahead.pattern.stops[ai];
      const actual = timeAt(behind, stop, now)! - shared[1];
      if (actual < 0 || (actual === 0 && ahead.trip > behind.trip)) continue;
      if (best && best.actual <= actual) continue;
      best = { ahead, behind, actual, scheduled: 0, kind: "normal" };
      at = stop;
    }
    if (best) {
      const scheduled = headway(vehicles, at);
      gaps.push({ ...best, scheduled, kind: classifyGap(best.actual, scheduled) });
    }
  }
  return gaps;
}
