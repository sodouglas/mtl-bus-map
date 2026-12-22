/** What is coming to a stop, grouped by line and destination. Pure, so it can be tested. */
import { timeAt, type Live } from "./motion";
import { headed, type Place } from "./stations";

export interface Arrivals {
  route: string;
  head: string;
  /** Soonest first. `stop` is the platform this trip uses. */
  next: { v: Live; time: number; stop: string }[];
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
