/**
 * Reads an agency's live feeds once on behalf of every visitor.
 *
 * TTC and STM regenerate bus and streetcar positions about every 30 s, so asking more
 * often gains nothing. Feeds are only fetched when somebody asks for them, never
 * twice at the same time, and errors back off instead of retrying in a loop.
 */
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type { AlertRow, Delay, Prediction, Snapshot, TripRow, VehicleRow } from "./liveTypes.ts";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

export type FeedName = "vehicles" | "trips" | "subway" | "alerts";

export interface Agency {
  name: string;
  feeds: Partial<Record<FeedName, { url: string; every: number }>>;
  headers?: Record<string, string>;
  /** What our ids for its rapid transit start with. Bus and streetcar ids have no prefix. */
  prefix: string;
  /** Every vehicle it reports is rapid transit. */
  onlyTrains?: boolean;
  /** It says how late a train is, not when it arrives, so its cancellations matter too: the timetable fills in the rest. */
  delays?: boolean;
  alerts: (bytes: Uint8Array, now: number) => Snapshot<AlertRow>;
  /** Set when it needs a key that this server doesn't have. */
  missingKey?: boolean;
}

export const TTC: Agency = {
  name: "TTC",
  feeds: {
    vehicles: { url: "https://bustime.ttc.ca/gtfsrt/vehicles", every: 30 },
    trips: { url: "https://bustime.ttc.ca/gtfsrt/trips", every: 60 },
    subway: { url: "https://gtfsrt.ttc.ca/trips/subway?format=binary", every: 30 },
    alerts: { url: "https://gtfsrt.ttc.ca/alerts/all?format=binary", every: 60 },
  },
  prefix: "S",
  // This feed calls rapid transit "1" to "6". Everywhere else its ids start with S.
  alerts: (bytes) => decodeAlerts(bytes, (id) => (/^[1-6]$/.test(id) ? `S${id}` : id), (id) => id),
};

/**
 * Buses, and whether each metro line is running. STM publishes no metro positions.
 * An account reportedly gets 10,000 requests a day; these intervals can't pass 5,100.
 */
export const stm = (key: string | undefined): Agency => ({
  name: "STM",
  feeds: {
    vehicles: { url: "https://api.stm.info/pub/od/gtfs-rt/ic/v2/vehiclePositions", every: 30 },
    trips: { url: "https://api.stm.info/pub/od/gtfs-rt/ic/v2/tripUpdates", every: 60 },
    alerts: { url: "https://api.stm.info/pub/od/i3/v2/messages/etatservice", every: 120 },
  },
  headers: { apikey: key?.trim() ?? "" },
  prefix: "S",
  alerts: decodeStatus,
  missingKey: !key?.trim(),
});

/** The REM publishes a timetable and service alerts, but no positions or predictions. */
export const REM: Agency = {
  name: "REM",
  feeds: { alerts: { url: "https://storage.googleapis.com/transit-terminal-alerts-bucket-production/rem_montreal.pb", every: 120 } },
  prefix: "R",
  // Dated by when we asked: the file may only be rewritten when an alert changes.
  alerts: (bytes, now) => ({ ...decodeAlerts(bytes, (id) => `R${id}`, (id) => `R${id}`), t: now }),
};

/** Commuter trains. exo doesn't say how often a key may ask, so this stays as gentle as for STM. */
export const exo = (key: string | undefined): Agency => {
  const url = (feed: string) => `https://exo.chrono-saeiv.com/api/opendata/v1/TRAINS/${feed}`;
  return {
    name: "exo",
    feeds: {
      vehicles: { url: url("vehicleposition"), every: 30 },
      subway: { url: url("tripupdate"), every: 60 },
      alerts: { url: url("alert"), every: 120 },
    },
    headers: { "Ocp-Apim-Subscription-Key": key?.trim() ?? "" },
    prefix: "X",
    onlyTrains: true,
    delays: true,
    alerts: (bytes) => decodeAlerts(bytes, (id) => `X${id}`, (id) => `X${id}`),
    missingKey: !key?.trim(),
  };
};

const MIN_SPACING = 20;
const MAX_BACKOFF = 600;
/** First retry after an empty feed. Doubles each time, up to the usual interval. */
const EMPTY_RETRY = 5;
/** Past this age, showing nothing is more honest than showing old positions. */
const MAX_AGE = 300;

interface FeedState<T> {
  data: Snapshot<T> | null;
  nextAt: number;
  failures: number;
  empties: number;
  /** Why the last request failed. Never holds anything the agency sent back, only our own words or a status. */
  why: string;
  pending: Promise<void> | null;
}

const idle = <T>(): FeedState<T> => ({ data: null, nextAt: 0, failures: 0, empties: 0, why: "", pending: null });

function decodeVehicles(bytes: Uint8Array, prefix: string): Snapshot<VehicleRow> {
  const feed = FeedMessage.decode(bytes);
  const rows: VehicleRow[] = [];
  for (const { vehicle: v } of feed.entity) {
    // Vehicles without a trip are deadheading or parked: not something to wait for.
    if (!v?.position || !v.trip?.tripId || !v.trip.routeId) continue;
    const row: VehicleRow = [
      v.vehicle?.id ?? "", prefix + v.trip.routeId, v.trip.tripId,
      +v.position.longitude.toFixed(6), +v.position.latitude.toFixed(6),
      v.position.bearing ?? 0, Number(v.timestamp ?? feed.header.timestamp), v.currentStopSequence ?? 0,
    ];
    // Decoded messages answer 0 ("empty") for a field that was never sent.
    if (Object.hasOwn(v, "occupancyStatus")) row.push(v.occupancyStatus as number);
    rows.push(row);
  }
  return { t: Number(feed.header.timestamp), rows };
}

/** Decoded messages answer 0 for a delay that was never sent. */
const delayOf = (e: object | null | undefined) => (e && Object.hasOwn(e, "delay") ? Number((e as { delay: number }).delay) : null);

function decodeTrips(bytes: Uint8Array, prefix: string, delays = false): Snapshot<TripRow> {
  const feed = FeedMessage.decode(bytes);
  const { SKIPPED, NO_DATA } = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship;
  const { CANCELED } = GtfsRealtimeBindings.transit_realtime.TripDescriptor.ScheduleRelationship;
  const rows: TripRow[] = [];
  for (const { tripUpdate: u } of feed.entity) {
    if (!u?.trip.tripId || !u.trip.routeId) continue;
    if (u.trip.scheduleRelationship === CANCELED) {
      if (delays) rows.push([u.trip.tripId, prefix + u.trip.routeId, "", []]);
      continue;
    }
    const calls: Prediction[] = [];
    const late: Delay[] = [];
    for (const s of u.stopTimeUpdate ?? []) {
      if (s.scheduleRelationship === SKIPPED || s.scheduleRelationship === NO_DATA) continue;
      const time = Number(s.arrival?.time ?? s.departure?.time ?? 0);
      if (time && s.stopSequence != null) calls.push([s.stopSequence, time]);
      const delay = delayOf(s.departure) ?? delayOf(s.arrival);
      if (delay !== null) late.push([s.stopSequence ?? 0, s.stopId ? prefix + s.stopId : "", delay]);
    }
    if (!late.length && delayOf(u) !== null) late.push([0, "", delayOf(u)!]);
    if (delays && !calls.length && late.length) rows.push([u.trip.tripId, prefix + u.trip.routeId, u.vehicle?.id ?? "", [], late]);
    if (calls.length) rows.push([u.trip.tripId, prefix + u.trip.routeId, u.vehicle?.id ?? "", calls]);
  }
  return { t: Number(feed.header.timestamp), rows, ...(!rows.length && feed.entity.length && { unused: `${feed.entity.length}, such as ${JSON.stringify(feed.entity[0]).slice(0, 600)}` }) };
}

/** TTC marks surveys as "other effect", so only what changes a rider's trip is listed here. */
const ALERT_KIND: Record<number, AlertRow[0]> = { 1: "closed", 4: "detour", 2: "change", 3: "change", 5: "change", 6: "change", 7: "change", 9: "change", 11: "access" };
/** `line` and `stop` turn the feed's ids into ours. */
function decodeAlerts(bytes: Uint8Array, line: (id: string) => string, stop: (id: string) => string): Snapshot<AlertRow> {
  const feed = FeedMessage.decode(bytes);
  const rows: AlertRow[] = [];
  for (const { alert: a } of feed.entity) {
    const kind = ALERT_KIND[a?.effect ?? 0];
    const texts = a?.headerText?.translation ?? [];
    const text = (texts.find((t) => t.language?.startsWith("en")) ?? texts[0])?.text.replace(/^[\s–-]+/, "").trim();
    if (!a || !kind || !text) continue;
    const about = a.informedEntity ?? [];
    const routes = [...new Set(about.flatMap((e) => (e.routeId ? [line(e.routeId)] : [])))];
    // A closed line lists every stop it misses, which nobody needs. Lifts only have stops.
    const stops = kind === "access" ? [...new Set(about.flatMap((e) => (e.stopId ? [stop(e.stopId)] : [])))] : [];
    if (!routes.length && !stops.length) continue;
    const periods = a.activePeriod?.length ? a.activePeriod : [{}];
    for (const p of periods) rows.push([kind, text, routes, stops, Number(p.start ?? 0), Number(p.end ?? 0)]);
  }
  return { t: Number(feed.header.timestamp), rows };
}

interface StmAlert {
  active_periods?: Period | Period[];
  informed_entities?: { route_short_name?: string; stop_code?: string }[];
  header_texts?: StmText[];
  description_texts?: StmText[];
}
type Period = { start?: number | null; end?: number | null };
type StmText = { language?: string; text?: string };

const NORMAL = /^(service normal du m[ée]tro|normal m[ée]tro service)\W*$/i;
const STOPPED = /\b(interrupt|interromp|suspend|no (métro )?service|aucun service|stopped|arrêt de service)/i;
const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** STM's service status is JSON, and lists a metro line even when all is well. */
/** Dated by when we asked: STM's own timestamp can be many minutes old while the status still holds. */
function decodeStatus(bytes: Uint8Array, now: number): Snapshot<AlertRow> {
  const { alerts } = JSON.parse(new TextDecoder().decode(bytes)) as { alerts?: StmAlert[] };
  if (!Array.isArray(alerts)) throw new Error("unexpected service status");
  const rows: AlertRow[] = [];
  for (const a of alerts) {
    const about = a.informed_entities ?? [];
    // Those with a stop are about one entrance or a moved stop, not the line.
    if (about.some((e) => e.stop_code)) continue;
    const routes = [...new Set(about.flatMap((e) => (e.route_short_name ? [/^[1245]$/.test(e.route_short_name) ? `S${e.route_short_name}` : e.route_short_name] : [])))];
    const says = (list: StmText[] | undefined, language: string) => plain(list?.find((t) => t.language === language)?.text ?? "");
    const en = says(a.description_texts, "en") || says(a.header_texts, "en");
    const fr = says(a.description_texts, "fr") || says(a.header_texts, "fr");
    const text = en || fr;
    if (!routes.length || !text || NORMAL.test(en) || NORMAL.test(fr)) continue;
    const metro = routes.some((r) => r.startsWith("S"));
    const kind = !metro ? "change" : STOPPED.test(text) ? "closed" : "delay";
    for (const p of [a.active_periods ?? {}].flat()) rows.push([kind, text, routes, [], p.start ?? 0, p.end ?? 0]);
  }
  return { t: now, rows };
}

/** The agency can't be asked at all, as opposed to not answering right now. */
class NoKey extends Error {}

export class Poller {
  private vehicles = idle<VehicleRow>();
  private trips = idle<TripRow>();
  private subway = idle<TripRow>();
  private alerts = idle<AlertRow>();
  /** Upstream requests made, for checking we stay polite. */
  calls = 0;
  private readonly get: typeof fetch;
  private readonly now: () => number;

  private readonly agency: Agency;

  constructor(agency: Agency, get: typeof fetch = (...a) => fetch(...a), now: () => number = () => Date.now() / 1000) {
    this.agency = agency;
    this.get = get;
    this.now = now;
  }

  private async read<T>(name: FeedName, state: FeedState<T>, decode: (b: Uint8Array, now: number) => Snapshot<T>): Promise<Snapshot<T>> {
    const { name: agency, feeds, missingKey } = this.agency;
    if (missingKey) throw new NoKey(`${agency} needs a key`);
    if (!state.pending && this.now() >= state.nextAt) {
      state.pending = this.refresh(name, state, decode).finally(() => {
        state.pending = null;
      });
    }
    // First visitor waits for data; later ones get what we have while it refreshes.
    if (state.pending && (!state.data || this.now() - state.data.t > 2 * (feeds[name]?.every ?? 0))) await state.pending;
    if (!state.data || this.now() - state.data.t > MAX_AGE) throw new Error(`${agency} ${name} feed unavailable: ${state.why || "out of date"}`);
    return state.data;
  }

  private async refresh<T>(name: FeedName, state: FeedState<T>, decode: (b: Uint8Array, now: number) => Snapshot<T>): Promise<void> {
    const feed = this.agency.feeds[name];
    if (!feed) return;
    const { url, every } = feed;
    this.calls++;
    let stage = "no reply";
    try {
      const res = await this.get(url, { headers: this.agency.headers, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        stage = `HTTP ${res.status}`;
        throw new Error(stage);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      stage = "unreadable reply";
      const fresh = decode(bytes, Math.floor(this.now()));
      state.failures = 0;
      state.why = "";
      if (!fresh.rows.length) {
        // Agencies now and then send a valid feed with nothing in it. Believe that only
        // once the last good data is about to be too old to show, as when service has ended.
        if (!state.data?.rows.length || this.now() - state.data.t > MAX_AGE - 2 * every) state.data = fresh;
        state.nextAt = this.now() + Math.min(every, EMPTY_RETRY * 2 ** state.empties++);
        return;
      }
      state.empties = 0;
      state.data = fresh;
      // Aim just after the next expected update, not a full interval after ours.
      state.nextAt = Math.max(this.now() + Math.min(MIN_SPACING, every), state.data.t + every + 2);
    } catch (e) {
      state.failures++;
      state.why = stage;
      state.nextAt = this.now() + Math.min(MAX_BACKOFF, every * 2 ** (state.failures - 1));
      console.warn(`${this.agency.name} ${name}: ${e instanceof Error ? e.message : e}`);
    }
  }

  private readVehicles = () => this.read("vehicles", this.vehicles, (b) => decodeVehicles(b, this.agency.onlyTrains ? this.agency.prefix : ""));
  private readTrips = (route: string) =>
    route.startsWith(this.agency.prefix)
      ? this.read("subway", this.subway, (b) => decodeTrips(b, this.agency.prefix, this.agency.delays))
      : this.read("trips", this.trips, (b) => decodeTrips(b, ""));

  /** Handles /vehicles, /subway, /alerts and /route/:id. Returns null for unknown paths. */
  async handle(path: string): Promise<Snapshot<VehicleRow | TripRow | AlertRow> | null> {
    if (path === "/vehicles") return this.readVehicles();
    if (path === "/subway") return this.readTrips(this.agency.prefix);
    if (path === "/alerts") {
      const { t, rows } = await this.read("alerts", this.alerts, this.agency.alerts);
      const now = this.now();
      return { t, rows: rows.filter(([, , , , start, end]) => start <= now && (!end || end > now)) };
    }
    const route = /^\/route\/([A-Za-z0-9]{1,8})$/.exec(path)?.[1];
    if (route) {
      const { t, rows } = await this.readTrips(route);
      return { t, rows: rows.filter((r) => r[1] === route) };
    }
    return null;
  }
}

/** Every agency the API serves, by its path. */
export const AGENCIES = {
  ttc: () => TTC,
  stm: (keys: Keys) => stm(keys.STM_API_KEY),
  rem: () => REM,
  exo: (keys: Keys) => exo(keys.EXO_API_KEY),
};

/** Secrets on the Worker, or environment variables in dev. Without one, that agency has no live data. */
export interface Keys {
  STM_API_KEY?: string;
  EXO_API_KEY?: string;
}

/** Turns a request path into a JSON response; used by the Worker and the dev server. */
export async function respond(poller: Poller, path: string): Promise<{ status: number; body: string }> {
  try {
    const data = await poller.handle(path);
    return data ? { status: 200, body: JSON.stringify(data) } : { status: 404, body: '{"error":"not found"}' };
  } catch (e) {
    // 501 tells the page to stop asking and leave this part out.
    return { status: e instanceof NoKey ? 501 : 503, body: JSON.stringify({ error: e instanceof Error ? e.message : "unavailable" }) };
  }
}
