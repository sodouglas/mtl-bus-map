import { useState } from "react";
import type { RouteData } from "../types";
import { MODE_LABELS, type RouteMode } from "../cityConfig";
import { RouteItem } from "./RouteItem";

interface Props {
  routes: RouteData[];
  selectedIds: Set<string>;
  colorMap: Map<string, string>;
  onToggle: (id: string) => void;
  showAgency: boolean;
  modes: RouteMode[];
}

const SEARCHABLE = new Set<RouteMode>(["bus", "streetcar"]);

/** Every route of the city, a tab per mode. Pressing one draws it on the map, or takes it off. */
export function RouteList({ routes, selectedIds, colorMap, onToggle, showAgency, modes }: Props) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<RouteMode>(modes[0]);

  const q = query.toLowerCase();
  const shown = routes.filter((r) => r.routeType === tab && (!q || [r.routeNumber, r.direction, r.name].some((text) => text.toLowerCase().includes(q))));

  return (
    <section className="all">
      <div className="all-head">
        <div className="tabs" role="group" aria-label="Kind of route">
          {modes.map((mode) => (
            <button key={mode} type="button" aria-pressed={tab === mode} onClick={() => { setTab(mode); setQuery(""); }}>{MODE_LABELS[mode]}</button>
          ))}
        </div>
        {SEARCHABLE.has(tab) && (
          <input type="search" className="field" placeholder="Search routes..." aria-label="Search routes" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
      </div>
      <ul className="list">
        {shown.map((r) => (
          <RouteItem key={r.id} route={r} color={selectedIds.has(r.id) ? (colorMap.get(r.id) ?? r.color) : undefined} pressed={selectedIds.has(r.id)} onPress={onToggle} showAgency={showAgency} />
        ))}
        {shown.length === 0 && routes.length > 0 && <li className="note">{q ? <>No routes match “{query}”</> : `No ${MODE_LABELS[tab].toLowerCase()} routes`}</li>}
      </ul>
    </section>
  );
}
