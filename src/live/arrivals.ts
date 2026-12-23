/** What is coming to a stop, grouped by line and destination. Pure, so it can be tested. */
import { timeAt, type Live } from "./motion";
import { headed, type Place } from "./stations";

export interface Arrivals {
  route: string;
  head: string;
  /** Soonest first. `stop` is the platform this trip uses. */
  next: { v: Live; time: number; stop: string }[];
}

/** Whole minutes as the page shows them, where 0 is "now". */
export const shownMinutes = (seconds: number) => (seconds < 45 ? 0 : Math.max(1, Math.floor(seconds / 60)));

/**
 * What is coming to any of these stops, soonest first. `places` are nearest first, and each line and
 * destination is listed once, at the first stop it serves. `walk` is the seconds it takes to get to a
 * stop: vehicles that leave before then are skipped, and what can't be reached at all (`missed`) goes last.
 */
export function arrivalsAround(places: Place[], lives: Map<string, Live[]>, now: number, walk: (p: Place) => number): (Arrivals & { place: Place; missed: boolean })[] {
  const seen = new Set<string>();
  const rows = places.flatMap((place) => {
    const here = place.routes.flatMap((id): [string, Live[]][] => (lives.has(id) ? [[id, lives.get(id)!]] : []));
    const fresh = arrivalsAt(place, here, now).filter((a) => !seen.has(`${a.route} ${a.head}`));
    fresh.forEach((a) => seen.add(`${a.route} ${a.head}`));
    const there = now + walk(place);
    return fresh.map((a) => {
      const inTime = a.next.filter((n) => n.time >= there);
      return { ...a, next: inTime.length ? inTime : a.next, place, missed: !inTime.length };
    });
  });
  // By the minute shown, not the second, so rows that read the same don't keep swapping. Then the nearer stop, as given.
  return rows.sort((a, b) => Number(a.missed) - Number(b.missed) || shownMinutes(a.next[0].time - now) - shownMinutes(b.next[0].time - now));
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
