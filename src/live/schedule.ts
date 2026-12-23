/** Which trips run right now according to the timetable, for metros with no live feed. */
import type { Prediction, RouteFile, Service } from "../../shared/liveTypes";
import { buildLive, secondsOfDay, type Live } from "./motion";

/** How far ahead to look, so a stop can list its next few departures. */
const AHEAD = 45 * 60;

const DAY = 86400;
const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });

/** The local calendar day as "20261225", its weekday (Monday = 0), and where its timetable starts. */
export function serviceDay(unix: number): { date: string; weekday: number; zero: number } {
  const [y, m, d] = localDate.format(unix * 1000).split("-").map(Number);
  const midday = Date.UTC(y, m - 1, d, 17) / 1000;
  // GTFS counts from "noon minus 12 h", which stays right when the clocks change.
  const zero = midday - (secondsOfDay(midday) - 12 * 3600) - 12 * 3600;
  return { date: `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}`, weekday: (new Date(midday * 1000).getUTCDay() + 6) % 7, zero };
}

export function runsOn(s: Service, date: string, weekday: number): boolean {
  if (s.added.includes(date)) return true;
  if (s.removed.includes(date)) return false;
  return s.days[weekday] === "1" && date >= s.from && date <= s.to;
}

/**
 * TTC's file covers two weeks, and the next one may reach us days late. Until then, the usual
 * days of the week are a better guess than an empty line.
 */
const GRACE = 14;

/** The same services, with those that ran until the file's last day kept going a little longer. */
function extended(services: Service[]): Service[] {
  const last = services.reduce((a, s) => (s.to > a ? s.to : a), "");
  if (!last) return services;
  const to = new Date(Date.UTC(+last.slice(0, 4), +last.slice(4, 6) - 1, +last.slice(6) + GRACE)).toISOString().slice(0, 10).replaceAll("-", "");
  return services.map((s) => (s.to === last ? { ...s, to } : s));
}

export function scheduledLives(file: RouteFile, now: number): Live[] {
  const out: Live[] = [];
  const services = extended(file.services ?? []);
  // Yesterday too: trips after midnight belong to the evening before.
  for (const day of [serviceDay(now - DAY), serviceDay(now)]) {
    const running = services.map((s) => runsOn(s, day.date, day.weekday));
    for (const [trip, [p, profile, start, service]] of Object.entries(file.trips)) {
      if (service === undefined || !running[service]) continue;
      const offsets = file.profiles[profile];
      const begins = day.zero + start;
      if (begins > now + AHEAD || begins + offsets[offsets.length - 1] < now - 30) continue;
      const calls = file.patterns[p].seqs.map((seq, i): Prediction => [seq, begins + offsets[i]]);
      const live = buildLive(file, trip, "", calls, null, now);
      if (live) out.push({ ...live, late: 0, scheduled: true });
    }
  }
  return out;
}
