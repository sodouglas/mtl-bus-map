/** What the page can say about one train, streetcar or bus. Pure, so it can be tested. */
import type { City } from "./cities";
import { distanceAt, findGaps, type Live } from "./motion";

export interface Neighbour {
  live: Live;
  /** Seconds between the two at the next stop they share. */
  apart: number;
}

export interface Details {
  /** Stops already served, and how many the whole trip has. */
  done: number;
  total: number;
  /** When it reaches its last stop. `about` when that leans on the timetable. */
  ends: number;
  about: boolean;
  ahead: Neighbour | null;
  behind: Neighbour | null;
}

export function detailsOf(v: Live, sameWay: Live[], now: number): Details {
  const at = distanceAt(v.knots, now);
  const total = v.pattern.stops.length;
  const done = v.started ? v.pattern.dist.filter((d) => d <= at + 5).length : 0;

  // The feed may only predict the next few stops. From there, use the scheduled run time.
  const [seq, time] = v.calls[v.calls.length - 1];
  const i = v.pattern.seqs.indexOf(seq);
  const rest = i < 0 ? 0 : v.profile[total - 1] - v.profile[i];

  const running = sameWay.filter((o) => o.started || o === v);
  const gaps = findGaps(running, now);
  const front = gaps.find((g) => g.behind === v);
  const rear = gaps.filter((g) => g.ahead === v).sort((a, b) => a.actual - b.actual)[0];
  return {
    done,
    total,
    ends: time + rest,
    about: rest > 0,
    ahead: front ? { live: front.ahead, apart: front.actual } : null,
    behind: rear ? { live: rear.behind, apart: rear.actual } : null,
  };
}

/** Cars and metres, for rapid transit. Other vehicles vary too much within a route to say. */
export function trainSize(city: City, route: string): { cars: number; metres: number } {
  const [cars, length] = city.trainOn?.[route] ?? city.train;
  return { cars, metres: Math.round(cars * length) };
}
