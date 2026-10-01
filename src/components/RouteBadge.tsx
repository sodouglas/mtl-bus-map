import type { RouteData } from "../types";
import { readableOn } from "../routeColors";

interface Props {
  route: RouteData;
  color: string;
}

export function RouteBadge({ route, color }: Props) {
  const rail = route.routeType === "metro" || route.routeType === "train";
  return (
    <span
      className={`route-badge${rail ? " route-badge--rail" : ""}`}
      style={{ background: color, color: readableOn(color) }}
      aria-hidden="true"
    >
      {route.routeNumber}
    </span>
  );
}
