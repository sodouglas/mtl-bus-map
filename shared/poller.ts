/**
 * Reads an agency's live feeds once on behalf of every visitor.
 *
 * TTC and STM regenerate bus and streetcar positions about every 30 s, so asking more
 * often gains nothing. Feeds are only fetched when somebody asks for them, never
 * twice at the same time, and errors back off instead of retrying in a loop.
 */
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import protobuf from "protobufjs/minimal.js";
import type { AlertRow, Delay, LiftRow, Prediction, Snapshot, TripRow, VehicleRow } from "./liveTypes.ts";

const { Reader } = protobuf;
const { FeedHeader, FeedEntity } = GtfsRealtimeBindings.transit_realtime;

/**
 * Reads a feed one entry at a time. Decoding a whole feed first takes many times its own size in memory,
 * and one Durable Object with 128 MB serves every agency.
 */
function read(bytes: Uint8Array): { t: number; entities: Generator<GtfsRealtimeBindings.transit_realtime.FeedEntity> } {
  const fields = function* (wanted: number) {
    const reader = Reader.create(bytes);
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      if (tag === wanted) yield reader;
      else reader.skipType(tag & 7);
    }
  };
  // Field 1 of the message is its header, and each field 2 is an entry. Both have a length in front (wire type 2).
  const [head] = fields((1 << 3) | 2);
  if (!head) throw new Error("no header");
  const { timestamp } = FeedHeader.decode(head, head.uint32());
  const entities = (function* () {
    for (const reader of fields((2 << 3) | 2)) yield FeedEntity.decode(reader, reader.uint32());
  })();
  return { t: Number(timestamp), entities };
}

export type FeedName = "vehicles" | "trips" | "subway" | "alerts" | "lifts";

export interface Agency {
  name: string;
  /** `open` is a public page: it needs no key, and must never be sent one. Several addresses are read as one. */
  feeds: Partial<Record<FeedName, { url: string | string[]; every: number; open?: boolean }>>;
  headers?: Record<string, string>;
  /** What our ids for its rapid transit start with. Bus and streetcar ids have no prefix. */
  prefix: string;
  /** Every vehicle it reports is rapid transit. */
  onlyTrains?: boolean;
  /** It says how late a train is, not when it arrives, so its cancellations matter too: the timetable fills in the rest. */
  delays?: boolean;
  alerts: (bytes: Uint8Array, now: number) => Snapshot<AlertRow>;
  /** Most requests to make in any 24 hours, over all its feeds. */
  daily?: number;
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
  alerts: (bytes) => decodeAlerts(bytes, (id) => (/^[1-6]$/.test(id) ? `S${id}` : id), (id) => `S${id}`),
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
    // Not open data: what STM's own metro pages read. Nothing else says which elevators work.
    lifts: { url: ["1", "2", "4", "5"].map((line) => `https://www.stm.info/en/metrolines/equipmentstatus?noLine=${line}`), every: 300, open: true },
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

/** TransLink's rapid transit, West Coast Express and SeaBus. Its other ids are bus routes. */
const TRANSLINK_LINES = ["30053", "30052", "13686", "6770", "6771"];

/** Buses only: the public feeds have nothing on SkyTrain, the West Coast Express or SeaBus, except in the alerts. */
export const translink = (key: string | undefined): Agency => {
  const url = (feed: string) => `https://gtfsapi.translink.ca/v3/${feed}?apikey=${encodeURIComponent(key?.trim() ?? "")}`;
  const line = (id: string) => (TRANSLINK_LINES.includes(id) ? `S${id}` : id);
  return {
    name: "TransLink",
    feeds: {
      vehicles: { url: url("gtfsposition"), every: 30 },
      trips: { url: url("gtfsrealtime"), every: 60 },
      alerts: { url: url("gtfsalerts"), every: 600 },
    },
    prefix: "S",
    daily: 1000,
    alerts: (bytes, now) => ({ ...decodeAlerts(bytes, line, (id) => `S${id}`, true), t: now }),
    missingKey: !key?.trim(),
  };
};

/** What is left of a daily allowance. */
export interface Budget {
  left: number;
  /** When it was counted, in unix seconds. */
  at: number;
}

/** Remembers a budget while the server sleeps. Forgetting it would allow a second day's worth. */
export interface Ledger {
  load(): Promise<Budget | undefined>;
  save(budget: Budget): void;
}

/**
 * Keeps to a daily allowance whenever the agency's day starts: 40% can be spent at once and the
 * rest comes back evenly over 24 hours, so no 24 hours can hold more than the allowance.
 */
class Allowance {
  private readonly most: number;
  private readonly perSecond: number;
  private budget: Budget | null = null;
  private readonly ledger: Ledger | undefined;

  constructor(daily: number, ledger?: Ledger) {
    this.most = daily * 0.4;
    this.perSecond = (daily * 0.6) / 86400;
    this.ledger = ledger;
  }

  private async left(now: number): Promise<number> {
    this.budget ??= (await this.ledger?.load()) ?? { left: this.most, at: now };
    const { left, at } = this.budget;
    this.budget = { left: Math.min(this.most, left + Math.max(0, now - at) * this.perSecond), at: now };
    return this.budget.left;
  }

  /** Counts one request, or says that there is none to spend. */
  async spend(now: number): Promise<boolean> {
    if ((await this.left(now)) < 1) return false;
    this.budget!.left--;
    this.ledger?.save(this.budget!);
    return true;
  }

  /** How many times longer to wait between requests. Grows once half is gone, so it slows down instead of running out. */
  async stretch(now: number): Promise<number> {
    return Math.max(1, this.most / 2 / Math.max(1, await this.left(now)));
  }
}

const MIN_SPACING = 20;
const MAX_BACKOFF = 600;
/** First retry after an empty feed. Doubles each time, up to the usual interval. */
const EMPTY_RETRY = 5;
/** Past this age, showing nothing is more honest than showing old positions. */
const MAX_AGE = 300;
/** An agency with a daily allowance is asked less often on a busy day, so its data gets older. The page says how old. */
const MAX_AGE_RATIONED = 600;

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
  const { t, entities } = read(bytes);
  const rows: VehicleRow[] = [];
  for (const { vehicle: v } of entities) {
    // Vehicles without a trip are deadheading or parked: not something to wait for.
    if (!v?.position || !v.trip?.tripId || !v.trip.routeId) continue;
    // TransLink sends 0, 0 for a bus that has lost its GPS.
    if (!v.position.latitude && !v.position.longitude) continue;
    const row: VehicleRow = [
      v.vehicle?.id ?? "", prefix + v.trip.routeId, v.trip.tripId,
      +v.position.longitude.toFixed(6), +v.position.latitude.toFixed(6),
      Object.hasOwn(v.position, "bearing") ? (v.position.bearing as number) : -1, Number(v.timestamp ?? t), v.currentStopSequence ?? 0,
    ];
    // Decoded messages answer 0 ("empty") for a field that was never sent.
    if (Object.hasOwn(v, "occupancyStatus")) row.push(v.occupancyStatus as number);
    rows.push(row);
  }
  return { t, rows };
}

/** Decoded messages answer 0 for a delay that was never sent. */
const delayOf = (e: object | null | undefined) => (e && Object.hasOwn(e, "delay") ? Number((e as { delay: number }).delay) : null);

function decodeTrips(bytes: Uint8Array, prefix: string, delays = false): Snapshot<TripRow> {
  const { t, entities } = read(bytes);
  const { SKIPPED, NO_DATA } = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship;
  const { CANCELED } = GtfsRealtimeBindings.transit_realtime.TripDescriptor.ScheduleRelationship;
  const rows: TripRow[] = [];
  let sent = 0;
  let sample = "";
  for (const entity of entities) {
    if (!sent++) sample = JSON.stringify(entity).slice(0, 600);
    const u = entity.tripUpdate;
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
  return { t, rows, ...(!rows.length && sent && { unused: `${sent}, such as ${sample}` }) };
}

/** TTC marks surveys as "other effect", so only what changes a rider's trip is listed here. */
const ALERT_KIND: Record<number, AlertRow[0]> = { 1: "closed", 4: "detour", 2: "change", 3: "change", 5: "change", 6: "change", 7: "change", 9: "change", 11: "access" };
const LIFT = /\b(elevators?|lifts?|ascenseurs?)\b/i;
const ONE_TRIP = /\btrip leaving\b/i;
const OVER = /^reinstated\b|\b(?:detour|delay) has cleared\b/i;
/**
 * `line` and `stop` turn the feed's ids into ours. `stop` is only used for elevators and escalators, so it can
 * assume a station. With `whole`, only an alert that names no stop closes a line,
 * since a closed line's trains are taken off the map. TransLink also sends one such alert for each cancelled
 * trip, and keeps alerts whose text says they are over.
 */
function decodeAlerts(bytes: Uint8Array, line: (id: string) => string, stop: (id: string) => string, whole = false): Snapshot<AlertRow> {
  const { t, entities } = read(bytes);
  const rows: AlertRow[] = [];
  for (const { alert: a } of entities) {
    const effect = ALERT_KIND[a?.effect ?? 0];
    const texts = a?.headerText?.translation ?? [];
    const text = (texts.find((t) => t.language?.startsWith("en")) ?? texts[0])?.text.replace(/^[\s–-]+/, "").trim();
    if (!a || !effect || !text || (whole && OVER.test(text))) continue;
    const kind = whole && effect === "closed" && (ONE_TRIP.test(text) || a.informedEntity?.some((e) => e.stopId)) ? "change" : effect === "access" && LIFT.test(text) ? "lift" : effect;
    const about = a.informedEntity ?? [];
    const routes = [...new Set(about.flatMap((e) => (e.routeId ? [line(e.routeId)] : [])))];
    // A closed line lists every stop it misses, which nobody needs. Lifts only have stops.
    const stops = kind === "access" || kind === "lift" ? [...new Set(about.flatMap((e) => (e.stopId ? [stop(e.stopId)] : [])))] : [];
    if (!routes.length && !stops.length) continue;
    const periods = a.activePeriod?.length ? a.activePeriod : [{}];
    for (const p of periods) rows.push([kind, text, routes, stops, Number(p.start ?? 0), Number(p.end ?? 0)]);
  }
  return { t, rows };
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

/**
 * STM's elevators, from the fragment its metro pages load: one block per station, with an elevator picture only where
 * there is one. Anything but its "in service" picture is passed on in STM's words, since no list of them is published.
 */
function decodeLifts(bytes: Uint8Array, now: number): Snapshot<LiftRow> {
  const rows: LiftRow[] = [];
  for (const block of new TextDecoder().decode(bytes).split(/(?=id="equipment-status-)/).slice(1)) {
    const [, line, station] = /^id="equipment-status-(\d+)-(\d+)"/.exec(block) ?? [];
    const pictures = (block.match(/<img[^>]*>/g) ?? []).filter((img) => img.includes("/img/elevator"));
    if (!station || !pictures.length) continue;
    const broken = pictures.find((img) => !/\/elevator_service_in\.svg/.test(img));
    rows.push([`S${line}`, station, broken ? plain(/alt="([^"]*)"/.exec(broken)?.[1] ?? "") || "Elevator out of service" : ""]);
  }
  // Every line but one has elevators, so none at all means that the page has changed.
  if (!rows.length) throw new Error("unexpected elevator status");
  return { t: now, rows };
}

/** The agency can't be asked at all, as opposed to not answering right now. */
class NoKey extends Error {}

export class Poller {
  private vehicles = idle<VehicleRow>();
  private trips = idle<TripRow>();
  private subway = idle<TripRow>();
  private alerts = idle<AlertRow>();
  private lifts = idle<LiftRow>();
  /** Upstream requests made, for checking we stay polite. */
  calls = 0;
  private readonly get: typeof fetch;
  private readonly now: () => number;

  private readonly agency: Agency;
  private readonly allowance: Allowance | null;
  private readonly maxAge: number;

  constructor(agency: Agency, get: typeof fetch = (...a) => fetch(...a), now: () => number = () => Date.now() / 1000, ledger?: Ledger) {
    this.agency = agency;
    this.allowance = agency.daily ? new Allowance(agency.daily, ledger) : null;
    this.maxAge = agency.daily ? MAX_AGE_RATIONED : MAX_AGE;
    this.get = get;
    this.now = now;
  }

  private async read<T>(name: FeedName, state: FeedState<T>, decode: (b: Uint8Array, now: number) => Snapshot<T>): Promise<Snapshot<T>> {
    const { name: agency, feeds, missingKey } = this.agency;
    if (missingKey && !feeds[name]?.open) throw new NoKey(`${agency} needs a key`);
    if (!state.pending && this.now() >= state.nextAt) {
      state.pending = this.refresh(name, state, decode).finally(() => {
        state.pending = null;
      });
    }
    // First visitor waits for data; later ones get what we have while it refreshes.
    if (state.pending && (!state.data || this.now() - state.data.t > 2 * (feeds[name]?.every ?? 0))) await state.pending;
    if (!state.data || this.now() - state.data.t > Math.max(this.maxAge, 2 * (feeds[name]?.every ?? 0))) throw new Error(`${agency} ${name} feed unavailable: ${state.why || "out of date"}`);
    return state.data;
  }

  private async refresh<T>(name: FeedName, state: FeedState<T>, decode: (b: Uint8Array, now: number) => Snapshot<T>): Promise<void> {
    const feed = this.agency.feeds[name];
    if (!feed) return;
    const { url } = feed;
    if (this.allowance && !(await this.allowance.spend(this.now()))) {
      state.why = "daily limit reached";
      state.nextAt = this.now() + 60;
      return;
    }
    // Alerts are few enough to keep their pace.
    const every = feed.every * (name === "alerts" ? 1 : ((await this.allowance?.stretch(this.now())) ?? 1));
    const urls = [url].flat();
    this.calls += urls.length;
    let stage = "no reply";
    try {
      const parts = await Promise.all(urls.map(async (u) => {
        const res = await this.get(u, { headers: feed.open ? undefined : this.agency.headers, signal: AbortSignal.timeout(10_000) });
        if (!res.ok) {
          stage = `HTTP ${res.status}`;
          throw new Error(stage);
        }
        return new Uint8Array(await res.arrayBuffer());
      }));
      const bytes = parts.length === 1 ? parts[0] : new Uint8Array(await new Blob(parts).arrayBuffer());
      stage = "unreadable reply";
      const fresh = decode(bytes, Math.floor(this.now()));
      state.failures = 0;
      state.why = "";
      if (!fresh.rows.length) {
        // Agencies now and then send a valid feed with nothing in it. Believe that only
        // once the last good data is about to be too old to show, as when service has ended.
        if (!state.data?.rows.length || this.now() - state.data.t > this.maxAge - 2 * feed.every) state.data = fresh;
        state.nextAt = this.now() + (this.allowance ? every : Math.min(every, EMPTY_RETRY * 2 ** state.empties++));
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

  /** Handles /vehicles, /subway, /alerts, /lifts and /route/:id. Returns null for unknown paths. */
  async handle(path: string): Promise<Snapshot<VehicleRow | TripRow | AlertRow | LiftRow> | null> {
    if (path === "/vehicles") return this.readVehicles();
    if (path === "/subway") return this.readTrips(this.agency.prefix);
    if (path === "/alerts") {
      const { t, rows } = await this.read("alerts", this.alerts, this.agency.alerts);
      const now = this.now();
      return { t, rows: rows.filter(([, , , , start, end]) => start <= now && (!end || end > now)) };
    }
    if (path === "/lifts" && this.agency.feeds.lifts) return this.read("lifts", this.lifts, decodeLifts);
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
  translink: (keys: Keys) => translink(keys.TRANSLINK_API_KEY),
};

/** Secrets on the Worker, or environment variables in dev. Without one, that agency has no live data. */
export interface Keys {
  STM_API_KEY?: string;
  EXO_API_KEY?: string;
  TRANSLINK_API_KEY?: string;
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
