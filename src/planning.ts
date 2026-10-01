import type { RouteData, SelectedLocation, StopData } from "./types";
import {
  distanceToPolyline,
  findClosestStop,
  haversineDistance,
} from "./geometry";

/** Average walking pace used for "~N min" estimates (about 4.8 km/h). */
export const WALK_METERS_PER_MIN = 80;
export const WALK_PRESETS = [100, 200, 400, 600] as const;
export const DEFAULT_WALK = 200;
/** Below this many results we offer to widen the walk. */
export const FEW_RESULTS = 5;

/** First part of a geocoder display name ("Mont-Royal station, Montréal" -> "Mont-Royal station"). */
export function shortName(displayName: string): string {
  const i = displayName.indexOf(",");
  return i === -1 ? displayName : displayName.slice(0, i);
}

export function walkMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / WALK_METERS_PER_MIN));
}

/** Distance in meters from a location to each route's path. */
export type RouteDistances = Map<string, number>;

export function routeDistances(
  routes: RouteData[],
  loc: SelectedLocation | null,
): RouteDistances | null {
  if (!loc) return null;
  const out: RouteDistances = new Map();
  for (const r of routes) {
    out.set(r.id, distanceToPolyline(loc.lat, loc.lng, r.path));
  }
  return out;
}

export interface PlanMatch {
  route: RouteData;
  /** Closest stop to the origin (or to the only endpoint set). */
  boardStop: StopData | null;
  /** Closest stop to the destination. Null when only one endpoint is set. */
  exitStop: StopData | null;
  /** Index of boardStop / exitStop in route.stops, or -1. */
  boardIndex: number;
  exitIndex: number;
  /** Walk to the board stop plus walk from the exit stop. */
  walkMeters: number;
  /**
   * Metro and train routes are one entry covering both directions, with stops
   * listed in one direction. True when the trip runs against that order.
   */
  reversed: boolean;
  /** Terminal the vehicle is heading to on this trip, when known. */
  towards: string | null;
}

function isBidirectional(route: RouteData): boolean {
  return route.routeType === "metro" || route.routeType === "train";
}

/** Terminal names of a metro/train entry, from "A / B" or the first and last stop. */
function terminals(route: RouteData): [string, string] | null {
  const parts = route.direction.split(" / ").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) return [parts[0], parts[1]];
  const s = route.stops;
  if (s.length >= 2) return [s[0].name, s[s.length - 1].name];
  return null;
}

function isLoop(route: RouteData): boolean {
  const s = route.stops;
  if (s.length < 3) return false;
  return (
    haversineDistance(s[0].lat, s[0].lng, s[s.length - 1].lat, s[s.length - 1].lng) < 200
  );
}

function describe(
  route: RouteData,
  origin: SelectedLocation | null,
  destination: SelectedLocation | null,
  dOrigin: RouteDistances | null,
  dDest: RouteDistances | null,
): PlanMatch | null {
  const stops = route.stops ?? [];
  const only = origin ?? destination;
  if (!only) return null;

  if (stops.length === 0) {
    const meters =
      (dOrigin?.get(route.id) ?? 0) + (dDest?.get(route.id) ?? 0);
    return {
      route,
      boardStop: null,
      exitStop: null,
      boardIndex: -1,
      exitIndex: -1,
      walkMeters: meters,
      reversed: false,
      towards: null,
    };
  }

  if (origin && destination) {
    const bi = findClosestStop(origin.lat, origin.lng, stops);
    const ei = findClosestStop(destination.lat, destination.lng, stops);
    const reversed = bi > ei;
    // Bus entries are one direction of travel, so a reversed trip would carry
    // you the wrong way (the opposite direction has its own entry). Metro and
    // train entries cover both directions, so those are kept and flagged.
    if (reversed && !isBidirectional(route) && !isLoop(route)) return null;
    const b = stops[bi];
    const e = stops[ei];
    const t = isBidirectional(route) ? terminals(route) : null;
    return {
      route,
      boardStop: b,
      exitStop: e,
      boardIndex: bi,
      exitIndex: ei,
      walkMeters:
        haversineDistance(origin.lat, origin.lng, b.lat, b.lng) +
        haversineDistance(e.lat, e.lng, destination.lat, destination.lng),
      reversed,
      towards: t ? (reversed ? t[0] : t[1]) : null,
    };
  }

  const i = findClosestStop(only.lat, only.lng, stops);
  const s = stops[i];
  return {
    route,
    boardStop: s,
    exitStop: null,
    boardIndex: i,
    exitIndex: -1,
    walkMeters: haversineDistance(only.lat, only.lng, s.lat, s.lng),
    reversed: false,
    towards: null,
  };
}

function compareRoutes(a: PlanMatch, b: PlanMatch): number {
  if (a.walkMeters !== b.walkMeters) return a.walkMeters - b.walkMeters;
  return a.route.routeNumber.localeCompare(b.route.routeNumber, undefined, {
    numeric: true,
  });
}

export interface PlanInput {
  routes: RouteData[];
  origin: SelectedLocation | null;
  destination: SelectedLocation | null;
  dOrigin: RouteDistances | null;
  dDest: RouteDistances | null;
}

/** Routes within the given walking distances, with board/exit stops, shortest walk first. */
export function planMatches(
  input: PlanInput,
  originRadius: number,
  destinationRadius: number,
): PlanMatch[] {
  const { routes, origin, destination, dOrigin, dDest } = input;
  if (!origin && !destination) return [];
  const out: PlanMatch[] = [];
  for (const r of routes) {
    const nearO = origin ? (dOrigin?.get(r.id) ?? Infinity) <= originRadius : true;
    const nearD = destination
      ? (dDest?.get(r.id) ?? Infinity) <= destinationRadius
      : true;
    if (!nearO || !nearD) continue;
    const m = describe(r, origin, destination, dOrigin, dDest);
    if (m) out.push(m);
  }
  return out.sort(compareRoutes);
}

export interface WidenSuggestion {
  radius: number;
  count: number;
  extra: number;
}

/**
 * Smallest preset above the current walking distance that yields more
 * routes than we have now, or null if widening does not help.
 */
export function suggestWiden(
  input: PlanInput,
  currentOrigin: number,
  currentDestination: number,
  currentCount: number,
): WidenSuggestion | null {
  const current = Math.max(currentOrigin, currentDestination);
  for (const p of WALK_PRESETS) {
    if (p <= current) continue;
    const count = planMatches(input, p, p).length;
    if (count > currentCount) {
      return { radius: p, count, extra: count - currentCount };
    }
  }
  return null;
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters / 10) * 10} m`;
}
