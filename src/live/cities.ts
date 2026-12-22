import type { Vehicle } from "./models";

export type Size = [cars: number, length: number, width: number, height: number];

/** The metro in Montréal runs from its timetable. Everything else comes from a live feed. */
export const isLive = (city: City, route: string) => city.live || !route.startsWith("S");

/** What differs between the two cities. Everything else on the live page is shared. */
export interface City {
  id: "toronto" | "montreal";
  name: string;
  agency: string;
  /** Folder under public/live/, and the API's path. */
  files: "ttc" | "stm";
  /** Whether rapid transit has a live feed. If not, the page must say so. Buses always do. */
  live: boolean;
  /** Rapid transit routes, shown in the city view. */
  trains: string;
  centre: [number, number];
  /** Desktop and phone zoom for the city view. */
  zoom: [number, number];
  /** Metres from the centre that still count as "in the area". */
  reach: number;
  /** Train sizes in metres as [cars, length of each, width, height], for the city and lines that differ. */
  train: Size;
  trainOn?: Record<string, Size>;
  /** The real vehicle on each rapid transit line, and on streetcar and bus routes. */
  models: Record<string, Vehicle>;
  /** The colours on the agency's signs, by the colour in its schedule files, where the two differ. */
  signs?: Record<string, string>;
  credit: string;
}

export const CITIES: Record<City["id"], City> = {
  toronto: {
    id: "toronto", name: "Toronto", agency: "TTC", files: "ttc", live: true, trains: "S1 S2 S4 S6",
    centre: [-79.385, 43.665], zoom: [12.2, 11.2], reach: 45_000, train: [6, 23, 3.1, 3.6],
    // Four-car trains on Sheppard. Eglinton runs two trams of five sections, Finch West one of four.
    trainOn: { S4: [4, 23, 3.1, 3.6], S5: [10, 6.16, 2.65, 3.6], S6: [4, 12.1, 2.65, 3.6] },
    models: { S1: "rocket", S2: "t1", S4: "rocket", S5: "freedom", S6: "citadis", streetcar: "outlook", bus: "ttc-bus" },
    // From TTC's Signage and Wayfinding Standards (November 2023), 3.3: Lines 1, 2, 4, 5 and 6, then regular, express and night routes.
    signs: {
      "#d5c82b": "#f8c300", "#008000": "#00923f", "#b300b3": "#a21a68", "#ff8000": "#eb8738", "#808080": "#969594",
      "#ed1c24": "#da251d", "#00a651": "#00923f", "#0054a6": "#024182",
    },
    credit: "Transit data: TTC, Open Government Licence – Toronto",
  },
  montreal: {
    id: "montreal", name: "Montréal", agency: "STM", files: "stm", live: false, trains: "S1 S2 S4 S5",
    centre: [-73.645, 45.512], zoom: [11.4, 10.3], reach: 35_000, train: [9, 17, 2.5, 3.6],
    // The Blue line's trains are shorter. Green mixes both kinds; most of its trains are Azur.
    trainOn: { S5: [6, 17, 2.5, 3.6] },
    models: { S1: "azur", S2: "azur", S4: "mr73", S5: "mr73", bus: "stm-bus" },
    credit: "Transit data: STM, CC BY 4.0",
  },
};
