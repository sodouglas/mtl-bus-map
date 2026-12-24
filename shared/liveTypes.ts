/** Types shared by the data script, the live poller and the live page. */

export type Mode = "subway" | "streetcar" | "bus";

/** [longitude, latitude, metres along the shape] */
export type ShapePoint = [number, number, number];

export interface NetworkRoute {
  id: string;
  short: string;
  name: string;
  mode: Mode;
  color: string;
  /** Its sign is blue on white with a moon, as TTC's Blue Night routes are. Set by the page, not in the file. */
  night?: boolean;
  /** A ferry. It is grouped with the trains, but must not be called one. */
  boat?: boolean;
  /** One simplified [lon, lat] line per direction. */
  lines: [number, number][][];
}

export interface NetworkFile {
  generated: string;
  routes: NetworkRoute[];
}

/**
 * Whether a wheelchair can board here, as the agency says: 1 yes, 2 no, 0 when it doesn't say. A list means yes,
 * but only for these routes, at a station whose lines differ.
 */
export type Access = 0 | 1 | 2 | string[];

/** [id, name, longitude, latitude, route ids, access, the agency's number for the station where its elevator status needs it] */
export type StopRow = [string, string, number, number, string[], Access?, string?];

export interface Pattern {
  shape: number;
  dir: number;
  head: string;
  stops: string[];
  seqs: number[];
  /** Metres along the shape for each stop. */
  dist: number[];
}

/** When a set of trips runs. Dates are "20261225"; `days` is seven 0/1 flags from Monday. */
export interface Service {
  days: string;
  from: string;
  to: string;
  added: string[];
  removed: string[];
}

export interface RouteFile {
  id: string;
  shapes: ShapePoint[][];
  patterns: Pattern[];
  /** Seconds after the trip's start for each stop. */
  profiles: number[][];
  /** Only for routes without a live feed, where the page must work out what runs today. */
  services?: Service[];
  /** trip id -> [pattern, profile, start in seconds after midnight, service] */
  trips: Record<string, [pattern: number, profile: number, start: number, service?: number]>;
}

/** The bearing is -1 when the agency doesn't send one. */
/** [vehicle id, route id, trip id, lon, lat, bearing, fix time, stop sequence, how full (GTFS's own code), if sent] */
export type VehicleRow = [string, string, string, number, number, number, number, number, number?];
/** [stop sequence, predicted unix time] */
export type Prediction = [number, number];
/** [stop sequence or 0, stop id or "", seconds late], for an agency that says how late a train is instead of when it arrives. */
export type Delay = [number, string, number];
/** [trip id, route id, vehicle id, predictions, delays]. With neither predictions nor delays, the trip is cancelled. */
export type TripRow = [string, string, string, Prediction[], Delay[]?];

/**
 * [kind, text, route ids, stop ids, start, end]. "closed", "delay" and "detour" are happening
 * now, "change" is planned, "lift" is an elevator out of service, and "access" is an escalator or another
 * accessibility problem. Times are unix, end 0 is open.
 */
export type AlertRow = ["closed" | "delay" | "detour" | "change" | "lift" | "access", string, string[], string[], number, number];

/** [route id, station number, what the agency says is wrong or ""], for each line at each station that has elevators. */
export type LiftRow = [string, string, string];

/** `t` is when the agency generated the data (unix seconds), not when we fetched it. */
export interface Snapshot<T> {
  t: number;
  rows: T[];
  /** How many entries the agency sent and what one looks like, when we could use none. For finding out why a feed looks empty. */
  unused?: string;
}
