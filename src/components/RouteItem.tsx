import type { CSSProperties } from "react";
import type { RouteData } from "../types";
import { RouteBadge } from "./RouteBadge";

interface Props {
  route: RouteData;
  /** Its colour on the map while it is drawn there. */
  color?: string;
  pressed: boolean;
  onPress: (id: string) => void;
  showAgency: boolean;
}

export function RouteItem({ route, color, pressed, onPress, showAgency }: Props) {
  const metro = route.routeType === "metro";
  // A metro line's name only repeats its number, and some agencies give the direction as the name.
  const named = !metro && route.routeType !== "train" && route.name && route.name !== route.direction;
  const main = named ? route.name : route.direction || route.name;
  const small = [showAgency && !metro && route.agency, named && route.direction].filter(Boolean).join(" · ");
  return (
    <li>
      <button type="button" className="row" aria-pressed={pressed} onClick={() => onPress(route.id)}>
        <RouteBadge route={route} />
        <span className="row-main">{main}{small && <small>{small}</small>}</span>
        <i className="swatch" aria-hidden style={color ? ({ "--c": color } as CSSProperties) : undefined} />
      </button>
    </li>
  );
}
