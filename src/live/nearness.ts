import type { Mode } from "../../shared/liveTypes";

/**
 * The zooms between which each kind of street vehicle grows in. From afar the map answers "how is the
 * network running", which is about trains. Close up it answers "what can I catch here".
 */
export const NEAR: Record<Exclude<Mode, "subway">, [from: number, to: number]> = { streetcar: [12.7, 13.2], bus: [13.7, 14.2] };

/** From here in, the page is about the streets on screen, not the city. Buses are the last to come in. */
export const isLocal = (zoom: number) => zoom >= NEAR.bus[1];

/** How much of a vehicle to show at a zoom, 0 to 1. Trains always show. */
export function nearness(mode: Mode, zoom: number): number {
  if (mode === "subway") return 1;
  const [from, to] = NEAR[mode];
  return Math.max(0, Math.min(1, (zoom - from) / (to - from)));
}
