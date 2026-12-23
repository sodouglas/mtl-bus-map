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
  /** As the weather service words it, such as "Light snow". */
  name: string;
  /** °C */
  temperature: number;
  /** Unix time of the observation, in milliseconds. */
  observed: number;
  /** Share of the sky covered, 0 to 1. */
  cloud: number;
  /** How hard it falls, 0 to 1. */
  rain: number;
  snow: number;
  /** How thick, 0 to 1. */
  fog: number;
}

/** What Environment Canada's words for the current conditions mean for the picture. */
export function conditionOf(text: string): Omit<Weather, "temperature" | "observed"> {
  const has = (words: RegExp) => words.test(text);
  const strength = has(/light/i) ? 0.4 : has(/heavy/i) ? 1 : 0.7;
  const thunder = has(/thunder/i);
  // Snow wins over rain in "Rain and Snow". Snow that only drifts still means a white ground.
  const snow = has(/ice crystals/i) ? 0.2 : has(/snow|flurr|ice pellets/i) ? strength : 0;
  const rain = snow ? 0 : thunder ? Math.max(0.7, strength) : has(/drizzle/i) ? 0.25 : has(/rain|shower|hail|squall/i) ? strength : 0;
  const fog = has(/fog/i) ? 1 : has(/mist|haze|smoke|dust/i) ? 0.5 : 0;
  const cloud = has(/mainly (sunny|clear)/i) ? 0.2 : has(/sunny|clear/i) ? 0 : has(/partly/i) ? 0.5 : has(/mostly cloudy/i) ? 0.8 : has(/cloudy|overcast/i) ? 1 : 0.9;
  return { name: text.charAt(0).toUpperCase() + text.slice(1).toLowerCase(), cloud, rain, snow, fog };
}

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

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
  /** The light spreading over the ground from the sun's side: colours from the sun outwards, red, green, blue and strength. */
  glow: Rgba[];
  /** 0 to 1: how clearly the sun itself shows at the edge of the map. Only while it is low. */
  disc: number;
  /** 0 to 1: how dark buildings' shadows are. */
  cast: number;
  /** 0 to 1: how dark the clouds' shadows on the ground are. */
  shadows: number;
  rain: number;
  snow: number;
}

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** The wash at each height of the sun. The page turns from dark to light between them, so lettering never sits on a mid grey. */
const NIGHT: [number, Rgb[]][] = [[-16, [[1.1, 1.18, 1.46]]], [-9, [[1.25, 1.28, 1.72]]], [-3, [[1.85, 1.62, 2.1]]]];
const DAYTIME: [number, Rgb[]][] = [[-3, [[0.86, 0.8, 0.97]]], [1, [[1.0, 0.92, 1.05]]], [7, [[1.05, 0.99, 1.04]]], [16, [[1.045, 1.035, 1.01]]]];
const DUSK = -3;

/** The sun's glow at each height, from the sun outwards. It carries the colours of a sunset, so the ground needs no tint. */
const g = (hex: string, strength: number): Rgba => [...(parse(hex).map((c) => c / 255) as Rgb), strength];
const GLOW_NIGHT: [number, Rgba[]][] = [
  [-10, [g("#3c3f78", 0), g("#3c3f78", 0), g("#1d2340", 0), g("#1d2340", 0)]],
  [-6, [g("#d0647a", 0.5), g("#7d4a8c", 0.36), g("#3c3f78", 0.2), g("#1d2340", 0.1)]],
  [-3, [g("#ff9a5c", 0.8), g("#e0607a", 0.55), g("#74509a", 0.4), g("#2a3160", 0.3)]],
];
const GLOW_DAY: [number, Rgba[]][] = [
  [-3, [g("#ffab5e", 0.84), g("#f57c74", 0.55), g("#b088c4", 0.42), g("#7f93c8", 0.4)]],
  [0, [g("#ffcb6b", 0.88), g("#ff9463", 0.56), g("#ea94ae", 0.4), g("#93a6dc", 0.38)]],
  [6, [g("#ffdc8c", 0.78), g("#ffb08f", 0.36), g("#f7b9cc", 0.26), g("#a5bdf2", 0.32)]],
  [16, [g("#fff2c8", 0.55), g("#fff1d6", 0.25), g("#ffffff", 0), g("#cfdef2", 0.12)]],
];

function between<T extends number[]>(keys: [number, T[]][], altitude: number): T[] {
  const i = keys.findIndex(([a]) => altitude <= a);
  if (i === 0) return keys[0][1];
  if (i < 0) return keys[keys.length - 1][1];
  const [[a, from], [b, to]] = [keys[i - 1], keys[i]];
  return from.map((stop, k) => stop.map((c, j) => mix(c, to[k][j], (altitude - a) / (b - a))) as T);
}

export const isDay = (sun: Sun) => sun.altitude > DUSK;

/** Without weather, the sky is clear: only the time of day shows. */
export function skyOf(sun: Sun, weather: Weather | null): Sky {
  const { altitude, azimuth } = sun;
  const day = isDay(sun);
  const { rain, snow, fog, cloud: cover } = weather ?? { rain: 0, snow: 0, fog: 0, cloud: 0 };
  // Cloud takes the colour out of the light, and some of the light with it.
  const grey = cover ** 1.5;
  const [clear] = between(day ? DAYTIME : NIGHT, altitude);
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
      color: `rgb(${255} ${Math.round(255 - 32 * low)} ${Math.round(255 - 36 * low)})`,
    },
    glow: between(day ? GLOW_DAY : GLOW_NIGHT, altitude).map(([r, gr, b, s]) => [r, gr, b, s * (1 - 0.92 * grey)]),
    disc: clamp(altitude + 1.8) * clamp((10 - altitude) / 3) * clamp(1 - 1.3 * grey),
    cast: clamp((altitude + 0.8) / 4) * clamp(1 - 1.2 * grey),
    shadows: day ? clamp(4 * cover * (1 - cover)) * clamp((altitude + 1) / 8) : 0,
    rain,
    snow,
  };
}

/** Which way a building's shadow falls and how far, in metres east and north for each metre of height. */
export function shadowOf({ azimuth, altitude }: Sun): [number, number] {
  const a = azimuth * RAD;
  const long = 1 / Math.tan(Math.max(1, altitude) * RAD);
  return [-Math.sin(a) * long, -Math.cos(a) * long];
}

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

/** The outline around a set of points, closed: what a building and the tip of its shadow cover together. */
export function hull(points: number[][]): number[][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: number[][]) => {
    const out: number[][] = [];
    for (const p of list) {
      for (let n = out.length; n > 1; n = out.length) {
        const [a, b] = [out[n - 2], out[n - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out;
  };
  return [...half(sorted).slice(0, -1), ...half(sorted.reverse())];
}
