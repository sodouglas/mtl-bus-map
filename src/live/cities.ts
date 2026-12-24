import type { Vehicle } from "./models";

/** In metres. */
export type Size = [cars: number, length: number, width: number, height: number];

export type AgencyId = "ttc" | "stm" | "rem" | "exo" | "translink";

/** Who runs a set of lines, and what they tell us about them. */
export interface Agency {
  /** Folder under public/live/, and the API's path. */
  id: AgencyId;
  name: string;
  /** What riders call its trains. */
  trains: string;
  /** What its rapid transit route ids start with. Bus and streetcar ids have no prefix. */
  prefix: string;
  /** Where its trains' positions come from. "either" is live when its feed answers, and otherwise its timetable. */
  source: "live" | "timetable" | "either";
  /** What it publishes besides arrivals. */
  feeds: ("/vehicles" | "/alerts" | "/lifts")[];
  /** Which of them says when an elevator is out of service. Without one, the page says that it can't tell. */
  lifts?: "/alerts" | "/lifts";
  /** Train size, for lines that `trainOn` doesn't list. */
  train: Size;
  /** Seconds between updates on a busy day, when that is slower than the usual minute or two. Its feed only counts as interrupted after this. */
  slowest?: number;
  /** Its trains run in different lengths, so the page shouldn't state one. */
  varies?: boolean;
}

/** The one whose prefix the route has, or the city's main agency, which also runs the buses. */
export const agencyOf = (city: City, route: string): Agency => city.agencies.find((a) => route.startsWith(a.prefix)) ?? city.agencies[0];

const isTrain = (city: City, route: string) => city.agencies.some((a) => route.startsWith(a.prefix));

/** Whether a route's vehicles come from a live feed. `down` lists the agencies whose feed isn't answering. */
export function isLive(city: City, route: string, down: AgencyId[] = []): boolean {
  if (!isTrain(city, route)) return true;
  if (city.planned?.includes(route)) return false;
  const { id, source } = agencyOf(city, route);
  return source === "live" || (source === "either" && !down.includes(id));
}

/** Whether the timetable fills in what the feed leaves out, or stands in for it. */
export const hasTimetable = (city: City, route: string) => isTrain(city, route) && (!!city.planned?.includes(route) || agencyOf(city, route).source !== "live");

/** The API path with a route's predictions. An agency's trains come together, its buses by route. */
export const feedOf = (city: City, route: string) => `/${agencyOf(city, route).id}${isTrain(city, route) ? "/subway" : `/route/${route}`}`;

export const trainOf = (city: City, route: string): Size => city.trainOn?.[route] ?? agencyOf(city, route).train;

/** Whether a route only runs at night, by its number. Riders look for those apart, and by day they only repeat the others. */
export const isNight = (city: Pick<City, "nights">, short: string) => city.nights.test(short);

/** What differs between the cities. Everything else on the live page is shared. */
export interface City {
  id: "toronto" | "montreal" | "vancouver";
  name: string;
  /** The time zone of its clocks and timetable. */
  zone: string;
  /** The main one first. It must load; the map works without the others. */
  agencies: Agency[];
  /** Whether rapid transit has a live feed, apart from the lines in `planned`. If not, the page must say so. Buses always do. */
  live: boolean;
  /** Rapid transit routes shown in the city view, if not all of them. */
  trains?: string;
  /** Lines that follow the timetable although their agency has a live feed, because it says nothing usable about them. */
  planned?: string[];
  centre: [number, number];
  /** Desktop and phone zoom for the city view. */
  zoom: [number, number];
  /** Where a phone's city view looks, if not at the centre. Its map is tall, so there is room for more of the city to the north. */
  phoneCentre?: [number, number];
  /** Metres from the centre that still count as "in the area". */
  reach: number;
  /** Lines whose trains differ from the agency's others. */
  trainOn?: Record<string, Size>;
  /** The real vehicle on each rapid transit line, and on streetcar and bus routes. */
  models: Record<string, Vehicle>;
  /** The colours on the agency's signs, by the colour in its schedule files, where the two differ. */
  signs?: Record<string, string>;
  /** The numbers of its night routes. */
  nights: RegExp;
  /** Its night routes have a sign of their own: blue on white, with a moon. */
  nightSigns?: boolean;
  /** A stop riders know, as an example of what to search for. */
  example: string;
  /** Whether the route map (/map) has it too. */
  routeMap: boolean;
  /** Shown in the city panel, where the agency's terms ask for that. */
  legend?: string;
  /** What its stop signs add to a direction, as in "Northbound". STM just says "North", so it has none. */
  bound?: string;
  /** Fonts close to the ones on the agency's signs, for the numbers of lines and of bus and streetcar routes. */
  numbers: { line: string; route: string };
  credit: string;
}

const GEIST = '"Geist Variable", system-ui, sans-serif';

export const CITIES: Record<City["id"], City> = {
  toronto: {
    id: "toronto", name: "Toronto", zone: "America/Toronto", live: true, nights: /^3\d\d$/, nightSigns: true, example: "Spadina", routeMap: true, trains: "S1 S2 S4 S5 S6",
    // TTC's feed leaves Line 5 out, and lists Line 6 trains with arrival times stuck on 1 December 2026 (both checked 23 December).
    planned: ["S5", "S6"],
    agencies: [{ id: "ttc", name: "TTC", trains: "Subway", prefix: "S", source: "live", feeds: ["/vehicles", "/alerts"], lifts: "/alerts", train: [6, 23, 3.1, 3.6] }],
    centre: [-79.385, 43.665], zoom: [12.2, 11.2], phoneCentre: [-79.395, 43.705], reach: 45_000,
    // Four-car trains on Sheppard. Eglinton runs two trams of five sections, Finch West one of four.
    trainOn: { S4: [4, 23, 3.1, 3.6], S5: [10, 6.16, 2.65, 3.6], S6: [4, 12.1, 2.65, 3.6] },
    models: { S1: "rocket", S2: "t1", S4: "rocket", S5: "freedom", S6: "citadis", streetcar: "outlook", bus: "ttc-bus" },
    // Lines 1, 2, 4, 5 and 6 as drawn in TTC's Signage and Wayfinding Standards (November 2023), 3.5.1. Bus and streetcar colours already match.
    signs: { "#d5c82b": "#ffcb05", "#008000": "#00a651", "#b300b3": "#b30075", "#ff8000": "#f58220", "#808080": "#939598" },
    bound: "bound",
    // TTC's own for routes is Swiss 721, which isn't free.
    numbers: { line: GEIST, route: `"Roboto Condensed", ${GEIST}` },
    credit: "Transit data: TTC, Open Government Licence – Toronto",
  },
  montreal: {
    id: "montreal", name: "Montréal", zone: "America/Toronto", live: false, nights: /^3\d\d$/, example: "Berri", routeMap: true,
    agencies: [
      { id: "stm", name: "STM", trains: "Metro", prefix: "S", source: "timetable", feeds: ["/vehicles", "/alerts", "/lifts"], lifts: "/lifts", train: [9, 17, 2.5, 3.6] },
      { id: "rem", name: "REM", trains: "REM", prefix: "R", source: "timetable", feeds: ["/alerts"], train: [4, 19, 2.94, 3.9], varies: true },
      { id: "exo", name: "exo", trains: "exo", prefix: "X", source: "either", feeds: ["/vehicles", "/alerts"], train: [7, 25.9, 3, 4.8], varies: true },
    ],
    centre: [-73.645, 45.512], zoom: [11.4, 10.3], reach: 60_000,
    // The Blue line's trains are shorter. Green mixes both kinds; most of its trains are Azur.
    trainOn: { S5: [6, 17, 2.5, 3.6] },
    models: { S1: "azur", S2: "azur", S4: "mr73", S5: "mr73", bus: "stm-bus" },
    // STM's own is FF Transit, which isn't free. This is Mukta, set up in live.css.
    numbers: { line: `"Mukta Signs", ${GEIST}`, route: `"Mukta Signs", ${GEIST}` },
    credit: "Transit data: STM, REM and exo, CC BY 4.0",
  },
  vancouver: {
    // B.C. has kept UTC-7 all year since 2026. Named by its offset (the sign is backwards), because older browsers would still turn "America/Vancouver" back in winter.
    // Surrey's ordinary routes are 3xx, so here only an N means night.
    id: "vancouver", name: "Vancouver", zone: "Etc/GMT+7", live: false, nights: /^N\d+$/, example: "Granville", routeMap: false,
    // Lengths vary: Expo runs trains of two to six cars, from four generations.
    agencies: [{ id: "translink", name: "TransLink", trains: "SkyTrain, West Coast Express and SeaBus", prefix: "S", source: "timetable", feeds: ["/vehicles", "/alerts"], lifts: "/alerts", train: [4, 16.7, 2.65, 3.3], varies: true, slowest: 420 }],
    centre: [-123.05, 49.235], zoom: [11.1, 9.8], phoneCentre: [-123.01, 49.225], reach: 60_000,
    // Millennium, Canada Line, West Coast Express, SeaBus.
    trainOn: { S30052: [2, 16.7, 2.65, 3.3], S13686: [2, 20.5, 3, 3.5], S6770: [7, 25.9, 3, 4.8], S6771: [1, 34, 12.5, 8] },
    models: {},
    numbers: { line: GEIST, route: `"Roboto Condensed", ${GEIST}` },
    credit: "Transit data: TransLink",
    legend: "Route and arrival data used in this product or service is provided by permission of TransLink. TransLink assumes no responsibility for the accuracy or currency of the data used in this product or service.",
  },
};
