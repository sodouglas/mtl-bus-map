import type { CSSProperties } from "react";
import { ink } from "../live/badges";
import type { RouteData } from "../types";

/** The number as the agency's signs show it, drawn like the live map's. */
export function RouteBadge({ route }: { route: RouteData }) {
  const ttc = route.agency === "TTC";
  // TTC's file calls Lines 5 and 6 streetcars, but signs them as lines.
  const kind = route.routeType === "metro" || (ttc && /^[56]$/.test(route.routeNumber)) ? "subway" : ttc && /^3\d\d$/.test(route.routeNumber) ? "night" : route.routeType;
  return <span className={`badge badge--${kind}`} style={{ "--c": route.color, "--on": ink(route.color) } as CSSProperties}>{route.routeNumber}</span>;
}
