/**
 * Reads TTC's live feeds once on behalf of every visitor.
 *
 * TTC regenerates bus and streetcar positions about every 30 s, so asking more
 * often gains nothing. Feeds are only fetched when somebody asks for them, never
 * twice at the same time, and errors back off instead of retrying in a loop.
 */
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type { AlertRow, Prediction, Snapshot, TripRow, VehicleRow } from "./liveTypes.ts";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

type FeedName = "vehicles" | "trips" | "subway" | "alerts";

const FEEDS: Record<FeedName, { url: string; every: number }> = {
  vehicles: { url: "https://bustime.ttc.ca/gtfsrt/vehicles", every: 30 },
  trips: { url: "https://bustime.ttc.ca/gtfsrt/trips", every: 60 },
  subway: { url: "https://gtfsrt.ttc.ca/trips/subway?format=binary", every: 30 },
  alerts: { url: "https://gtfsrt.ttc.ca/alerts/all?format=binary", every: 60 },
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
  pending: Promise<void> | null;
}

const idle = <T>(): FeedState<T> => ({ data: null, nextAt: 0, failures: 0, empties: 0, pending: null });

function decodeVehicles(bytes: Uint8Array): Snapshot<VehicleRow> {
  const feed = FeedMessage.decode(bytes);
  const rows: VehicleRow[] = [];
  for (const { vehicle: v } of feed.entity) {
    // Vehicles without a trip are deadheading or parked: not something to wait for.
    if (!v?.position || !v.trip?.tripId || !v.trip.routeId) continue;
    rows.push([
      v.vehicle?.id ?? "", v.trip.routeId, v.trip.tripId,
      +v.position.longitude.toFixed(6), +v.position.latitude.toFixed(6),
      v.position.bearing ?? 0, Number(v.timestamp ?? feed.header.timestamp), v.currentStopSequence ?? 0,
    ]);
  }
  return { t: Number(feed.header.timestamp), rows };
}

function decodeTrips(bytes: Uint8Array, prefix: string): Snapshot<TripRow> {
  const feed = FeedMessage.decode(bytes);
  const { SKIPPED, NO_DATA } = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship;
  const { CANCELED } = GtfsRealtimeBindings.transit_realtime.TripDescriptor.ScheduleRelationship;
  const rows: TripRow[] = [];
  for (const { tripUpdate: u } of feed.entity) {
    if (!u?.trip.tripId || !u.trip.routeId || u.trip.scheduleRelationship === CANCELED) continue;
    const calls: Prediction[] = [];
    for (const s of u.stopTimeUpdate ?? []) {
      const time = Number(s.arrival?.time ?? s.departure?.time ?? 0);
      if (!time || s.stopSequence == null || s.scheduleRelationship === SKIPPED || s.scheduleRelationship === NO_DATA) continue;
      calls.push([s.stopSequence, time]);
    }
    if (calls.length) rows.push([u.trip.tripId, prefix + u.trip.routeId, u.vehicle?.id ?? "", calls]);
  }
  return { t: Number(feed.header.timestamp), rows };
}

/** TTC marks surveys as "other effect", so only what changes a rider's trip is listed here. */
const ALERT_KIND: Record<number, AlertRow[0]> = { 1: "closed", 4: "detour", 2: "change", 3: "change", 5: "change", 6: "change", 7: "change", 9: "change", 11: "access" };
/** This feed calls rapid transit "1" to "6". Everywhere else its ids start with S. */
const lineId = (id: string) => (/^[1-6]$/.test(id) ? `S${id}` : id);

function decodeAlerts(bytes: Uint8Array): Snapshot<AlertRow> {
  const feed = FeedMessage.decode(bytes);
  const rows: AlertRow[] = [];
  for (const { alert: a } of feed.entity) {
    const kind = ALERT_KIND[a?.effect ?? 0];
    const texts = a?.headerText?.translation ?? [];
    const text = (texts.find((t) => t.language?.startsWith("en")) ?? texts[0])?.text.replace(/^[\s–-]+/, "").trim();
    if (!a || !kind || !text) continue;
    const about = a.informedEntity ?? [];
    const routes = [...new Set(about.flatMap((e) => (e.routeId ? [lineId(e.routeId)] : [])))];
    // A closed line lists every stop it misses, which nobody needs. Lifts only have stops.
    const stops = kind === "access" ? [...new Set(about.flatMap((e) => e.stopId || []))] : [];
    if (!routes.length && !stops.length) continue;
    const periods = a.activePeriod?.length ? a.activePeriod : [{}];
    for (const p of periods) rows.push([kind, text, routes, stops, Number(p.start ?? 0), Number(p.end ?? 0)]);
  }
  return { t: Number(feed.header.timestamp), rows };
}

export class TtcPoller {
  private vehicles = idle<VehicleRow>();
  private trips = idle<TripRow>();
  private subway = idle<TripRow>();
  private alerts = idle<AlertRow>();
  /** Upstream requests made, for checking we stay polite. */
  calls = 0;
  private readonly get: typeof fetch;
  private readonly now: () => number;

  constructor(get: typeof fetch = (...a) => fetch(...a), now: () => number = () => Date.now() / 1000) {
    this.get = get;
    this.now = now;
  }

  private async read<T>(name: FeedName, state: FeedState<T>, decode: (b: Uint8Array) => Snapshot<T>): Promise<Snapshot<T>> {
    if (!state.pending && this.now() >= state.nextAt) {
      state.pending = this.refresh(name, state, decode).finally(() => {
        state.pending = null;
      });
    }
    // First visitor waits for data; later ones get what we have while it refreshes.
    if (state.pending && (!state.data || this.now() - state.data.t > 2 * FEEDS[name].every)) await state.pending;
    if (!state.data || this.now() - state.data.t > MAX_AGE) throw new Error(`TTC ${name} feed unavailable`);
    return state.data;
  }

  private async refresh<T>(name: FeedName, state: FeedState<T>, decode: (b: Uint8Array) => Snapshot<T>): Promise<void> {
    const { url, every } = FEEDS[name];
    this.calls++;
    try {
      const res = await this.get(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const fresh = decode(new Uint8Array(await res.arrayBuffer()));
      state.failures = 0;
      if (!fresh.rows.length) {
        // TTC now and then sends a valid feed with nothing in it. Believe that only
        // once the last good data is about to be too old to show, as when service has ended.
        if (!state.data?.rows.length || this.now() - state.data.t > MAX_AGE - 2 * every) state.data = fresh;
        state.nextAt = this.now() + Math.min(every, EMPTY_RETRY * 2 ** state.empties++);
        return;
      }
      state.empties = 0;
      state.data = fresh;
      // Aim just after TTC's next expected update, not a full interval after ours.
      state.nextAt = Math.max(this.now() + Math.min(MIN_SPACING, every), state.data.t + every + 2);
    } catch (e) {
      state.failures++;
      state.nextAt = this.now() + Math.min(MAX_BACKOFF, every * 2 ** (state.failures - 1));
      console.warn(`TTC ${name}: ${e instanceof Error ? e.message : e}`);
    }
  }

  private readVehicles = () => this.read("vehicles", this.vehicles, decodeVehicles);
  private readTrips = (route: string) =>
    route.startsWith("S")
      ? this.read("subway", this.subway, (b) => decodeTrips(b, "S"))
      : this.read("trips", this.trips, (b) => decodeTrips(b, ""));

  /** Handles /vehicles, /subway, /alerts and /route/:id. Returns null for unknown paths. */
  async handle(path: string): Promise<Snapshot<VehicleRow | TripRow | AlertRow> | null> {
    if (path === "/vehicles") return this.readVehicles();
    if (path === "/subway") return this.readTrips("S");
    if (path === "/alerts") {
      const { t, rows } = await this.read("alerts", this.alerts, decodeAlerts);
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

/** Turns a request path into a JSON response; used by the Worker and the dev server. */
export async function respond(poller: TtcPoller, path: string): Promise<{ status: number; body: string }> {
  try {
    const data = await poller.handle(path);
    return data ? { status: 200, body: JSON.stringify(data) } : { status: 404, body: '{"error":"not found"}' };
  } catch (e) {
    return { status: 503, body: JSON.stringify({ error: e instanceof Error ? e.message : "unavailable" }) };
  }
}
