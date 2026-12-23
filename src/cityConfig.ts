import { CITIES as LIVE, type City } from "./live/cities";
import { lastCity } from "./live/lastCity";
import { parseCity } from "./live/view";

export interface CityConfig {
  id: string;
  name: string;
  agency: string;
  center: [number, number];
  defaultZoom: number;
  bbox: string;
  dataFile: string;
  routeTypes: RouteMode[];
  /** The same city on the live map: its number fonts, credits and sky. */
  live: City;
}

export type RouteMode = "metro" | "streetcar" | "bus" | "train";

export const MODE_LABELS: Record<RouteMode, string> = {
  metro: "Metro",
  streetcar: "Streetcar",
  bus: "Bus",
  train: "Train",
};

export const CITIES: Record<string, CityConfig> = {
  stm: {
    id: "stm",
    name: LIVE.montreal.name,
    // RTL and exo refuse the build's downloads, so the map doesn't have their routes.
    agency: "STM, STL",
    center: [45.5017, -73.5673],
    defaultZoom: 11,
    bbox: "-74.1,45.30,-73.25,45.78",
    dataFile: "routes-data-montreal.json",
    routeTypes: ["metro", "bus", "train"],
    live: LIVE.montreal,
  },
  ttc: {
    id: "ttc",
    name: LIVE.toronto.name,
    agency: "TTC",
    center: [43.6532, -79.3832],
    defaultZoom: 12,
    bbox: "-79.64,43.58,-79.12,43.86",
    dataFile: "routes-data-ttc.json",
    routeTypes: ["metro", "streetcar", "bus"],
    live: LIVE.toronto,
  },
};

/** In the live map's order. */
export const CITY_LIST = [CITIES.ttc, CITIES.stm];

/** The city in the address, which the live map's link sets, or else the one last picked. */
export function firstCity(): CityConfig {
  const wanted = location.hash ? parseCity(location.hash) : lastCity();
  return CITY_LIST.find((c) => c.live === wanted) ?? CITIES.stm;
}
