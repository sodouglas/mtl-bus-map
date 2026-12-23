import { useState } from "react";
import type { RouteData } from "../types";
import { RouteItem } from "./RouteItem";

interface Props {
  /** In the order to list them. */
  routes: RouteData[];
  highlightedRouteIds: Set<string>;
  colorMap: Map<string, string>;
  onHighlightRoute: (id: string) => void;
  onClearAll: () => void;
  showStops: boolean;
  onToggleShowStops: () => void;
  showAgency: boolean;
}

/** The routes drawn on the map. Pressing one there or here makes it stand out from the others. */
export function SelectedRoutes({ routes, highlightedRouteIds, colorMap, onHighlightRoute, onClearAll, showStops, onToggleShowStops, showAgency }: Props) {
  const [open, setOpen] = useState(true);
  return (
    <section className="chosen">
      <h2>
        <button type="button" className="chosen-title" aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg className={`chevron${open ? " chevron--open" : ""}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
          On the map
        </button>
        <button type="button" className="show-stops" aria-pressed={showStops} onClick={onToggleShowStops}>
          <i aria-hidden />Show stops
        </button>
        <button type="button" onClick={onClearAll}>Clear</button>
      </h2>
      {open && (
        <ul className="list">
          {routes.map((r) => (
            <RouteItem key={r.id} route={r} color={colorMap.get(r.id) ?? r.color} pressed={highlightedRouteIds.has(r.id)} onPress={onHighlightRoute} showAgency={showAgency} />
          ))}
        </ul>
      )}
    </section>
  );
}
