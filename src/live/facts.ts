/** What the panels and the map both need to know. Kept out of `scene.ts`, so the panels don't have to wait for the map's code. */
import type { Mode, NetworkRoute } from "../../shared/liveTypes";
import type { Status } from "./motion";

export const STATUS_COLOR: Record<Status, string> = { early: "#2f6fde", ontime: "#1f9462", late: "#dd6b10" };
export const MODE_COLOR: Record<Mode, string> = { subway: "#d9a90b", streetcar: "#da251d", bus: "#3f5573" };

/**
 * Whether early, late and bunched mean anything. TTC's subway trip IDs point at timetable
 * trips hours away from the real ones, so only buses and streetcars can be compared.
 */
export const hasSchedule = (route: NetworkRoute) => route.mode !== "subway";

export function formatDistance(m: number): string {
  return m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}
