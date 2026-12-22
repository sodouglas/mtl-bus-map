/** The live appearance: where the sun is, what the weather is, and how both change the map's colours. Pure and tested. */
import type { Theme } from "./theme";

const RAD = Math.PI / 180;
const DAY = 86_400_000;

export interface Sun {
  /** Degrees above the horizon. */
  altitude: number;
  /** Degrees clockwise from north. */
  azimuth: number;
}

/** The sun's place in the sky, to within about half a degree (the Astronomical Almanac's short formula). */
export function sunAt(ms: number, [lon, lat]: [number, number]): Sun {
  const d = ms / DAY - 10_957.5;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = 23.439 * RAD;
  const dec = Math.asin(Math.sin(tilt) * Math.sin(l));
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(l), Math.cos(l));
  const h = (((18.697374558 + 24.06570982441908 * d) % 24) * 15 + lon) * RAD - ra;
  const p = lat * RAD;
  return {
    altitude: Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h)) / RAD,
    azimuth: (Math.atan2(-Math.sin(h) * Math.cos(dec), Math.sin(dec) * Math.cos(p) - Math.cos(dec) * Math.cos(h) * Math.sin(p)) / RAD + 360) % 360,
  };
}

/** The next sunrise or sunset. */
export function nextTurn(ms: number, at: [number, number]): { rises: boolean; ms: number } {
  // The sun's top edge touches the horizon while its centre is still 0.83° below.
  const up = (t: number) => sunAt(t, at).altitude > -0.833;
  const now = up(ms);
  let to = ms;
  do to += 600_000;
  while (up(to) === now && to < ms + DAY);
  let from = to - 600_000;
  while (to - from > 10_000) {
    const mid = (from + to) / 2;
    if (up(mid) === now) from = mid;
    else to = mid;
  }
  return { rises: !now, ms: to };
}

export interface Weather {
  /** WMO weather code. */
  code: number;
  /** Share of the sky covered, 0 to 1. */
  cloud: number;
  /** °C */
  temperature: number;
}

export interface Condition {
  name: string;
  /** How hard it falls, 0 to 1. */
  rain: number;
  snow: number;
  fog: number;
}

const dry = (name: string, fog = 0): Condition => ({ name, rain: 0, snow: 0, fog });
const wet = (name: string, rain: number): Condition => ({ name, rain, snow: 0, fog: 0 });
const white = (name: string, snow: number): Condition => ({ name, rain: 0, snow, fog: 0 });

/** What a WMO weather code means, in words and in what falls. */
export function conditionOf({ code, cloud }: Weather): Condition {
  if (code === 45 || code === 48) return dry("Fog", 1);
  if (code >= 95) return wet("Thunderstorm", 1);
  if (code === 85 || code === 86) return white("Snow showers", code === 86 ? 1 : 0.55);
  if (code >= 80) return wet("Showers", [0.4, 0.7, 1][code - 80] ?? 0.7);
  if (code >= 71) return white(code === 71 ? "Light snow" : code === 75 ? "Heavy snow" : "Snow", code === 71 ? 0.35 : code === 75 ? 1 : 0.65);
  if (code === 66 || code === 67) return wet("Freezing rain", code === 67 ? 0.9 : 0.45);
  if (code >= 61) return wet(code === 61 ? "Light rain" : code === 65 ? "Heavy rain" : "Rain", code === 61 ? 0.4 : code === 65 ? 1 : 0.7);
  if (code === 56 || code === 57) return wet("Freezing drizzle", 0.25);
  if (code >= 51) return wet("Drizzle", 0.25);
  return dry(cloud > 0.85 ? "Overcast" : cloud > 0.6 ? "Mostly cloudy" : cloud > 0.25 ? "Partly cloudy" : "Clear");
}

type Rgb = [number, number, number];

export interface Sky {
  theme: Theme;
  /** Street and place names on the map: stronger while a low sun tints the ground behind them. */
  text: string;
  /** Multiplies the theme's own map colours, channel by channel. */
  wash: Rgb;
  /** 0 to 1: how much of the difference between the map's shapes is lost in fog. */
  haze: number;
  /** 0 to 1: how far the ground has turned white, under snow or in fog. */
  white: number;
  /** Where the light on buildings and vehicles comes from. `power` is 1 for a clear noon. */
  sun: { azimuth: number; altitude: number; power: number; color: string };
  /** 0 to 1: how dark the clouds' shadows on the ground are. */
  shadows: number;
  rain: number;
  snow: number;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** The wash at each height of the sun. The page turns from dark to light between them, so lettering never sits on a mid grey. */
const NIGHT: [number, Rgb][] = [[-16, [1.1, 1.18, 1.46]], [-9, [1.25, 1.28, 1.72]], [-3, [1.85, 1.62, 2.1]]];
const DAYTIME: [number, Rgb][] = [[-3, [0.86, 0.78, 0.8]], [1, [0.97, 0.87, 0.79]], [7, [1.02, 0.965, 0.88]], [16, [1.045, 1.035, 1.01]]];
const DUSK = -3;

function washAt(keys: [number, Rgb][], altitude: number): Rgb {
  const i = keys.findIndex(([a]) => altitude <= a);
  if (i === 0) return keys[0][1];
  if (i < 0) return keys[keys.length - 1][1];
  const [[a, from], [b, to]] = [keys[i - 1], keys[i]];
  return from.map((c, k) => mix(c, to[k], (altitude - a) / (b - a))) as Rgb;
}

export const isDay = (sun: Sun) => sun.altitude > DUSK;

/** Without weather, the sky is clear: only the time of day shows. */
export function skyOf(sun: Sun, weather: Weather | null): Sky {
  const { altitude, azimuth } = sun;
  const day = isDay(sun);
  const { rain, snow, fog } = weather ? conditionOf(weather) : dry("");
  const cover = Math.max(weather?.cloud ?? 0, rain || snow || fog ? 0.9 : 0);
  // Cloud takes the colour out of the light, and some of the light with it.
  const grey = cover ** 1.5;
  const clear = washAt(day ? DAYTIME : NIGHT, altitude);
  const level = (clear[0] + clear[1] + clear[2]) / 3;
  const dim = 1 - (day ? 0.1 * grey + 0.07 * rain : 0.05 * grey);
  const cool: Rgb = [0.985, 1, 1.025];
  const wash = clear.map((c, i) => mix(c, level * cool[i], 0.8 * grey) * dim) as Rgb;

  const height = clamp((altitude + 2) / 22);
  const low = clamp(1 - Math.abs(altitude - 1) / 9) * (1 - grey);
  return {
    theme: day ? "light" : "dark",
    text: !day ? "#cfcfcf" : altitude < 12 ? "#333333" : "#4a4a4a",
    wash,
    haze: 0.75 * fog + 0.2 * Math.max(rain, snow),
    white: snow ? 0.25 + 0.3 * snow : 0.45 * fog,
    sun: {
      azimuth,
      altitude,
      power: (day ? 0.45 + 0.55 * height : 0.3) * (1 - 0.45 * grey),
      color: `rgb(${255} ${Math.round(255 - 60 * low)} ${Math.round(255 - 130 * low)})`,
    },
    shadows: day ? clamp(4 * cover * (1 - cover)) * clamp((altitude + 1) / 8) : 0,
    rain,
    snow,
  };
}

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

/** One of the theme's map colours as it looks under this sky. `ground` is the colour that fog fades it into. */
export function under(sky: Sky, hex: string, ground: string): string {
  const g = parse(ground);
  const snowy = sky.theme === "light" ? 255 : 120;
  const out = parse(hex).map((c, i) => {
    const v = mix(mix(c, g[i], sky.haze) * sky.wash[i], snowy, sky.white * (sky.theme === "light" ? 0.8 : 0.35));
    return Math.max(0, Math.min(255, Math.round(v)));
  });
  return `#${out.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
