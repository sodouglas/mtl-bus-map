import type { RouteData } from "./types";

export const ROUTE_PALETTE = [
  "#E63946",
  "#2A9D8F",
  "#7B2FF7",
  "#FF006E",
  "#06D6A0",
  "#3A86FF",
  "#FB5607",
  "#8338EC",
  "#00BBF9",
  "#F72585",
  "#1D3557",
  "#FF4CC3",
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Colors for the routes on the map. A route keeps the same color from one
 * search to the next (both directions share it); a collision with another
 * route on screen moves it to the next free palette slot. Metro lines keep
 * their official color and are left out.
 */
export function assignRouteColors(routes: RouteData[]): Map<string, string> {
  const out = new Map<string, string>();
  const byGroup = new Map<string, RouteData[]>();
  for (const r of routes) {
    if (r.routeType === "metro") continue;
    const key = `${r.agency}:${r.routeNumber}`;
    const list = byGroup.get(key);
    if (list) list.push(r);
    else byGroup.set(key, [r]);
  }
  const used = new Set<number>();
  for (const key of [...byGroup.keys()].sort()) {
    let idx = hash(key) % ROUTE_PALETTE.length;
    if (used.size < ROUTE_PALETTE.length) {
      while (used.has(idx)) idx = (idx + 1) % ROUTE_PALETTE.length;
    }
    used.add(idx);
    for (const r of byGroup.get(key)!) out.set(r.id, ROUTE_PALETTE[idx]);
  }
  return out;
}

/** Black or white, whichever reads better on the given hex background. */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const L =
    0.2126 * lin((n >> 16) & 255) +
    0.7152 * lin((n >> 8) & 255) +
    0.0722 * lin(n & 255);
  return L > 0.4 ? "#111" : "#fff";
}
