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
  /** One simplified [lon, lat] line per direction. */
  lines: [number, number][][];
}

export interface NetworkFile {
  generated: string;
  routes: NetworkRoute[];
}

/** [id, name, longitude, latitude, route ids] */
export type StopRow = [string, string, number, number, string[]];

export interface Pattern {
  shape: number;
  dir: number;
  head: string;
  stops: string[];
  seqs: number[];
  /** Metres along the shape for each stop. */
  dist: number[];
}

export interface RouteFile {
  id: string;
  shapes: ShapePoint[][];
  patterns: Pattern[];
  /** Seconds after the trip's start for each stop. */
  profiles: number[][];
  /** trip id -> [pattern, profile, start in seconds after midnight] */
  trips: Record<string, [number, number, number]>;
}

/** [vehicle id, route id, trip id, lon, lat, bearing, fix time, stop sequence] */
export type VehicleRow = [string, string, string, number, number, number, number, number];
/** [stop sequence, predicted unix time] */
export type Prediction = [number, number];
/** [trip id, route id, vehicle id, predictions] */
export type TripRow = [string, string, string, Prediction[]];

/** `t` is when the agency generated the data (unix seconds), not when we fetched it. */
export interface Snapshot<T> {
  t: number;
  rows: T[];
}
