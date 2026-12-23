/**
 * Intro slides for the live page. Screenshots live in public/welcome/ and are
 * regenerated with `node scripts/capture-intro.mjs <url> live`.
 */
import type { WelcomeSlide } from "../welcomeSlides";

const KEY = "routely-live-intro-dismissed-v1";

export function liveIntroSeen(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false; /* private mode */
  }
}

export function rememberLiveIntro(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* private mode */
  }
}

function shot(id: string, alt: string): WelcomeSlide["image"] {
  return {
    desktop: `welcome/live-${id}-desktop.webp`,
    mobile: `welcome/live-${id}-mobile.webp`,
    alt,
    width: 960,
    height: 720,
  };
}

export const LIVE_SLIDES: WelcomeSlide[] = [
  {
    id: "city",
    title: "Toronto transit, right now",
    body: "The whole city shows trains. Zoom in for streetcars, then buses, or pick one kind. Bus and streetcar GPS arrives about every 30 s. Subway positions are estimated from predicted arrivals.",
    image: shot(
      "city",
      "Map of Toronto with transit vehicles along their lines, above or beside counts of the trains, streetcars and buses in the live feed.",
    ),
  },
  {
    id: "trip",
    title: "Watch yours come to your stop",
    body: "Pick a stop, then an arrival, to see minutes and distance. Share your location and it also suggests when to leave, from a rough walking estimate.",
    image: shot(
      "trip",
      "A streetcar on a 3D street map, labelled with its route number and distance to go, with the minutes until it reaches the chosen stop.",
    ),
  },
  {
    id: "route",
    title: "Spot gaps and bunching",
    body: "Open a route to see which vehicles are running close together and where there is a long wait. It is worked out from predictions, so treat it as a guide.",
    image: shot(
      "route",
      "One route drawn on the map with its vehicles, above or beside a count of the bunched vehicles and long gaps in one direction.",
    ),
  },
];
