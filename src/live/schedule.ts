/** Which trips run right now according to the timetable, for trains with no live feed or a partial one. */
import type { Delay, Pattern, Prediction, RouteFile, Service, TripRow, VehicleRow } from "../../shared/liveTypes";
import { buildLive, MAX_OFF_ROUTE, secondsOfDay, snap, type Fix, type Live } from "./motion";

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

/** Seconds late at each stop. A delay holds until the next stop that has its own, as GTFS says, and nothing leaves early. */
function lateAt(pattern: Pattern, delays: Delay[]): number[] {
  const told = pattern.seqs.map((seq, i) => delays.find((d) => (d[0] ? d[0] === seq : d[1] === pattern.stops[i]))?.[2]);
  let late = told.find((d) => d !== undefined) ?? delays[0]?.[2] ?? 0;
  return told.map((d) => Math.max(0, (late = d ?? late)));
}

/** `delays` are what the agency says about some of the trips. Those no longer count as only scheduled. */
export function scheduledLives(file: RouteFile, now: number, delays?: Map<string, Delay[]>): Live[] {
  const out: Live[] = [];
  const services = extended(file.services ?? []);
  // Yesterday too: trips after midnight belong to the evening before.
  for (const day of [serviceDay(now - DAY), serviceDay(now)]) {
    const running = services.map((s) => runsOn(s, day.date, day.weekday));
    for (const [trip, [p, profile, start, service]] of Object.entries(file.trips)) {
      if (service === undefined || !running[service]) continue;
      const offsets = file.profiles[profile];
      const begins = day.zero + start;
      const told = delays?.get(trip);
      const late = told && lateAt(file.patterns[p], told);
      const calls = file.patterns[p].seqs.map((seq, i): Prediction => [seq, begins + offsets[i] + (late?.[i] ?? 0)]);
      if (calls[0][1] > now + AHEAD || calls[calls.length - 1][1] < now - 30) continue;
      const live = buildLive(file, trip, "", calls, null, now);
      if (live) out.push(late ? live : { ...live, late: 0, scheduled: true });
    }
  }
  return out;
}

/** A train that hasn't reported for this long is placed by the timetable instead. */
const SILENT = 600;

/**
 * A train with GPS but no predictions. Where it is against its timetable says how late it runs, and
 * the rest of its stops move by as much. Trains don't leave a station early, so it is never ahead.
 * The agency's own delays win, unless they have the train at its next stop before it got there.
 */
export function fromGps(file: RouteFile, trip: string, vehicle: string, fix: Fix, now: number, delays?: Delay[]): Live | null {
  const entry = file.trips[trip];
  if (!entry || fix.t < now - SILENT) return null;
  const { dist, seqs, shape } = file.patterns[entry[0]];
  const offsets = file.profiles[entry[1]];
  const at = snap(file.shapes[shape], fix.lon, fix.lat);
  if (at.off > MAX_OFF_ROUTE) return null;

  const next = dist.findIndex((d) => d > at.d + 40);
  const i = next < 0 ? dist.length - 1 : next;
  const run = i > 0 ? Math.max(0, Math.min(1, (at.d - dist[i - 1]) / (dist[i] - dist[i - 1] || 1))) : 0;
  const due = i > 0 ? offsets[i - 1] + run * (offsets[i] - offsets[i - 1]) : 0;
  // After midnight it still belongs to the evening before.
  const begins = [serviceDay(now - DAY), serviceDay(now)].map((day) => day.zero + entry[2]).sort((a, b) => Math.abs(fix.t - a - due) - Math.abs(fix.t - b - due))[0];
  const late = Math.max(0, fix.t - begins - due);
  // At its first station it is waiting to leave, so that stop is still ahead.
  const from = i <= 1 && at.d < dist[0] + 40 ? 0 : i;
  const told = delays && lateAt(file.patterns[entry[0]], delays);
  const trusted = told && begins + offsets[from] + told[from] >= fix.t ? told : null;
  return buildLive(file, trip, vehicle, seqs.slice(from).map((seq, k): Prediction => [seq, Math.round(begins + offsets[from + k] + (trusted?.[from + k] ?? late))]), { ...fix, seq: seqs[i] }, now);
}

/** Every train on a line whose feed can be partial: predicted, then placed by its GPS, then by the timetable. */
export function mixedLives(file: RouteFile, predicted: TripRow[], vehicles: VehicleRow[], now: number, asOf = now): Live[] {
  const fixes = new Map(vehicles.filter((r) => r[1] === file.id).map((r) => [r[2], { vehicle: r[0], lon: r[3], lat: r[4], t: r[6], seq: r[7] }]));
  const known = new Map<string, Live>();
  const delays = new Map<string, Delay[]>();
  const cancelled = new Set<string>();
  for (const [trip, route, vehicle, calls, late] of predicted) {
    if (late) delays.set(trip, late);
    else if (!calls.length) cancelled.add(trip);
    const v = route === file.id ? buildLive(file, trip, vehicle, calls, fixes.get(trip) ?? null, asOf) : null;
    if (v) known.set(trip, v);
  }
  for (const [trip, { vehicle, ...fix }] of fixes) {
    const v = known.has(trip) ? null : fromGps(file, trip, vehicle, fix, now, delays.get(trip));
    if (v) known.set(trip, v);
  }
  return [...known.values(), ...scheduledLives(file, now, delays).filter((v) => !known.has(v.trip) && !cancelled.has(v.trip))];
}
