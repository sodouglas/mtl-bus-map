/**
 * Welcome tour slides. Optional GIFs live in public/welcome/ (served from site root).
 * Naming: `{id}-desktop.gif` / `{id}-mobile.gif` under public/welcome/ (see slide `id` fields).
 * If only one variant exists, set gifSrcDesktop or gifSrcMobile — the UI uses it for both breakpoints.
 */
export interface WelcomeSlide {
  id: string;
  title: string;
  /** Paragraphs separated by blank lines (\n\n). */
  body: string;
  gifSrcDesktop?: string;
  gifSrcMobile?: string;
}

export const WELCOME_DISMISSED_KEY = "routely-welcome-dismissed-v1";

export const WELCOME_SLIDES: WelcomeSlide[] = [
  {
    id: "welcome",
    title: "Welcome to Routely!",
    body: `This is a map for exploring transit around you — see which buses, metro, and streetcars go where.

Plan a trip to see which routes connect two places, or switch to Browse routes to follow your curiosity about where lines run. (It is not live vehicle tracking, yet.)`,
    gifSrcDesktop: "welcome/welcome-desktop.gif",
  },
  {
    id: "places",
    title: "Start from a place",
    body: `Tap the start point to search for an address or neighborhood, use your location, or choose a spot on the map.

The circle around it shows the longest walk you accept to reach a stop — pick 100 to 600 m and the nearby routes update right away.`,
    gifSrcDesktop: "welcome/places-desktop.gif",
  },
  {
    id: "endpoints",
    title: "Origin and destination",
    body: `Your first place is where you are starting from — it shows up blue on the map. Add a destination when you want ideas for the other end of the trip; that end shows up red.

With both set, you get the routes that pass near both places, shortest walk first, with the stop to board and the stop to exit. Routely shows direct routes only — it does not plan transfers yet. Clear either field anytime if you only care about one side.`,
    gifSrcDesktop: "welcome/endpoints-desktop.gif",
  },
  {
    id: "pin",
    title: "Point on the map instead",
    body: `Sometimes it is easier to point exactly where you mean.

Choose on map, then click the map (or move the map under the pin on a phone) and confirm. You can drag a placed pin to adjust it — handy for corners, parks, or spots search does not quite know.`,
    gifSrcDesktop: "welcome/pin-desktop.gif",
  },
  {
    id: "explore",
    title: "Explore routes and stops",
    body: `Hover a line on the map to see which route it is. Click a line, or a result in the list, to focus on it — the others dim and the map zooms to the part of the route you would ride.

Turn on stop markers to see where you would board along the line; hover stops for names when you need them. Browse routes lists every line if you just want to look around.`,
    gifSrcDesktop: "welcome/explore-desktop.gif",
  },
  {
    id: "city",
    title: "Pick your city",
    body: `Use the agency buttons at the top of the panel to switch cities.

The whole map updates so you are looking at the right network for Montreal or Toronto.`,
    gifSrcDesktop: "welcome/city-desktop.gif",
  },
];
