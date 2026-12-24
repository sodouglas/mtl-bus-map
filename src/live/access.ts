/** What a rider who can't use stairs needs to know about a stop. No DOM, no map, so it can be tested. */
import type { AlertRow, LiftRow, Snapshot } from "../../shared/liveTypes";
import { agencyOf, type City } from "./cities";
import type { Place } from "./stations";

/** Elevator reports older than this, in seconds, no longer say anything about now. TransLink's are read every 10 minutes. */
const CURRENT = 1200;

/** STM's elevators as alerts, like the other agencies'. */
export const liftAlerts = (rows: LiftRow[], places: Place[]): AlertRow[] =>
  rows.flatMap(([route, number, wrong]): AlertRow[] => {
    const place = wrong ? places.find((p) => p.number === number && p.routes.includes(route)) : undefined;
    return place ? [["lift", `${place.name}: ${wrong}`, [], place.platforms, 0, 0]] : [];
  });

export interface Access {
  yes: string[];
  no: string[];
  /** Routes whose agency doesn't say. Never show these as accessible. */
  unknown: string[];
  /** Elevators out of service here, in the agency's words. */
  broken: string[];
  /** When the oldest of the elevator reports was made, or null if there is none or it is too old. */
  checked: number | null;
  /** Agencies here that never publish which elevators are out. */
  silent: string[];
}

/** `feeds` holds each path's last answer. */
export function accessOf(city: City, place: Place, alerts: AlertRow[], feeds: Record<string, Snapshot<unknown>>, now: number): Access {
  const { yes, no } = place.stepFree;
  const here = alerts.filter((a) => a[0] === "lift" && a[3].some((id) => place.platforms.includes(id)));
  const broken = [...new Set(here.map((a) => (a[1].startsWith(`${place.name}: `) ? a[1].slice(place.name.length + 2) : a[1])))];
  const agencies = [...new Set(yes.map((id) => agencyOf(city, id)))];
  const times = agencies.filter((a) => a.lifts).map((a) => feeds[`/${a.id}${a.lifts}`]?.t ?? -Infinity);
  const oldest = Math.min(...times);
  return {
    yes, no, broken,
    unknown: place.routes.filter((id) => !yes.includes(id) && !no.includes(id)),
    checked: place.station && times.length && now - oldest < CURRENT ? oldest : null,
    silent: agencies.filter((a) => !a.lifts).map((a) => a.name),
  };
}

/** Whether a platform can be reached without stairs right now: null when the agency doesn't say. */
export function reachable(place: Place | undefined, route: string, platform: string, alerts: AlertRow[]): "yes" | "no" | "broken" | null {
  if (place?.stepFree.no.includes(route)) return "no";
  if (!place?.stepFree.yes.includes(route)) return null;
  return alerts.some((a) => a[0] === "lift" && a[3].includes(platform)) ? "broken" : "yes";
}
