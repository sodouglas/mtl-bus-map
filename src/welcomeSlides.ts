/**
 * Intro slides for the map page. Screenshots live in public/welcome/ and are
 * regenerated with scripts/capture-intro.mjs.
 */
export interface WelcomeSlide {
  id: string;
  title: string;
  body: string;
  image: {
    /** Paths relative to the site base, e.g. "welcome/nearby-desktop.webp". */
    desktop: string;
    mobile: string;
    /** One description that holds for both variants. */
    alt: string;
    /** Intrinsic size of the desktop file; the mobile file shares its ratio. */
    width: number;
    height: number;
  };
}

export const WELCOME_DISMISSED_KEY = "routely-welcome-dismissed-v2";

function shot(id: string, alt: string): WelcomeSlide["image"] {
  return {
    desktop: `welcome/${id}-desktop.webp`,
    mobile: `welcome/${id}-mobile.webp`,
    alt,
    width: 960,
    height: 720,
  };
}

export const WELCOME_SLIDES: WelcomeSlide[] = [
  {
    id: "nearby",
    title: "See which lines pass near a place",
    body: "Search for a place or drop a pin, and Routely draws the whole of every transit line passing within a circle around it (200 m to start).",
    image: shot(
      "nearby",
      "Montreal map with a starting point set at Mont-Royal station and the full paths of the metro and bus lines that pass nearby drawn across the city.",
    ),
  },
  {
    id: "direct",
    title: "Add a destination for direct lines",
    body: "You get only the single lines that pass near both ends. Routely does not plan transfers, so an empty list does not mean you can't get there.",
    image: shot(
      "direct",
      "Metro and bus lines running between two places in Montreal, with a list headed “5 connecting routes” that begins with metro line 2.",
    ),
  },
  {
    id: "direction",
    title: "Check the direction before you go",
    body: "Both “31 Nord” and “31 Sud” can be listed, though only one gets you there. Routely has no arrival times or live vehicles.",
    image: shot(
      "direction",
      "Stop dots along the same connecting lines, with “Show stops” switched on in the list of routes.",
    ),
  },
];
