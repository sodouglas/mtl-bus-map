/** What is coming to a stop, grouped by line and destination. Pure, so it can be tested. */
import { timeAt, type Live } from "./motion";
import { headed, signOf, type Place } from "./stations";

export interface Arrivals {
  route: string;
  head: string;
  /** Soonest first. `stop` is the platform this trip uses. */
  next: { v: Live; time: number; stop: string }[];
}

/** Whole minutes as the page shows them, where 0 is "now". */
export const shownMinutes = (seconds: number) => (seconds < 45 ? 0 : Math.max(1, Math.floor(seconds / 60)));

/** One line going one way from the nearest stop it serves. */
export interface Catch {
  route: string;
  place: Place;
  /** Where the next ones go, soonest first: a line's vehicles don't all go to its end. */
  heads: string[];
  next: Arrivals["next"];
  /** The rider can't walk there in time for any of them. */
  missed: boolean;
}

/**
 * What is coming to any of these stops, soonest first. `places` are nearest first, and each line is
 * listed once each way, at the first stop it serves. `walk` is the seconds it takes to get to a stop:
 * vehicles that leave before then are skipped, and what can't be reached at all goes last.
 */
export function arrivalsAround(places: Place[], lives: Map<string, Live[]>, now: number, walk: (p: Place) => number): Catch[] {
  const rows = new Map<string, Catch>();
  for (const place of places) {
    const here = place.routes.flatMap((id): [string, Live[]][] => (lives.has(id) ? [[id, lives.get(id)!]] : []));
    const ways = new Map<string, Arrivals["next"]>();
    for (const a of arrivalsAt(place, here, now)) {
      // Trains are told apart by their last station, because their signs give no direction.
      const key = `${a.route} ${signOf(a.next[0].v.pattern.head).way ?? a.head}`;
      ways.set(key, [...(ways.get(key) ?? []), ...a.next]);
    }
    for (const [key, all] of ways) {
      if (rows.has(key)) continue;
      all.sort((a, b) => a.time - b.time);
      const inTime = all.filter((n) => n.time >= now + walk(place));
      const next = inTime.length ? inTime : all;
      rows.set(key, { route: key.split(" ")[0], place, heads: [...new Set(next.slice(0, 3).map((n) => headed(n.v)))], next, missed: !inTime.length });
    }
  }
  // By the minute shown, not the second, so rows that read the same don't keep swapping. Then the nearer stop, as given.
  return [...rows.values()].sort((a, b) => Number(a.missed) - Number(b.missed) || shownMinutes(a.next[0].time - now) - shownMinutes(b.next[0].time - now));
}

export function arrivalsAt(place: Place, lives: Iterable<[string, Live[]]>, now: number): Arrivals[] {
  const groups = new Map<string, Arrivals>();
  for (const [route, list] of lives) {
    for (const v of list) {
      // The last stop is where people get off, not where they board.
      const stop = v.pattern.stops.find((id) => place.platforms.includes(id));
      if (!stop || v.pattern.stops[v.pattern.stops.length - 1] === stop) continue;
      const time = timeAt(v, stop, now);
      if (time === null) continue;
      const key = `${route} ${headed(v)}`;
      if (!groups.has(key)) groups.set(key, { route, head: headed(v), next: [] });
      groups.get(key)!.next.push({ v, time, stop });
    }
  }
  const sorted = [...groups.values()];
  sorted.forEach((g) => g.next.sort((a, b) => a.time - b.time));
  return sorted.sort((a, b) => a.next[0].time - b.next[0].time);
}
