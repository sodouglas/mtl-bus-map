import type { RouteData } from "../types";
import { RouteBadge } from "./RouteBadge";

interface Props {
  route: RouteData;
  selected: boolean;
  color: string;
  onToggle: (id: string) => void;
  showAgency?: boolean;
}

export function RouteItem({ route, selected, color, onToggle, showAgency }: Props) {
  const title = route.name || route.routeNumber;
  const detail = [route.direction, showAgency ? route.agency : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <label
      className={`route-item${selected ? " route-item--selected" : ""}`}
      style={{ "--item-color": color } as React.CSSProperties}
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={() => onToggle(route.id)}
        className="sr-only"
      />
      <span className="check-box" aria-hidden="true" />
      <RouteBadge route={route} color={color} />
      <span className="route-label">
        <span className="route-name">{title}</span>
        {detail && <span className="route-detail">{detail}</span>}
      </span>
    </label>
  );
}
