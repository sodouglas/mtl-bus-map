import { useState } from "react";
import type { RouteData } from "../types";
import type { RouteMode } from "../cityConfig";
import { RouteItem } from "./RouteItem";

const TAB_LABELS: Record<RouteMode, string> = {
  metro: "Metro",
  streetcar: "Streetcar",
  bus: "Bus",
  train: "Train",
};

const SEARCHABLE: ReadonlySet<RouteMode> = new Set<RouteMode>(["bus", "streetcar"]);

interface Props {
  routes: RouteData[];
  selectedIds: Set<string>;
  colorMap: Map<string, string>;
  onToggle: (id: string) => void;
  onClearSelection: () => void;
  onPlan: () => void;
  availableModes: RouteMode[];
}

export function BrowsePanel({
  routes,
  selectedIds,
  colorMap,
  onToggle,
  onClearSelection,
  onPlan,
  availableModes,
}: Props) {
  const [query, setQuery] = useState("");
  const [activeTabRaw, setActiveTab] = useState<RouteMode>(
    availableModes.includes("bus") ? "bus" : availableModes[0],
  );
  const activeTab = availableModes.includes(activeTabRaw)
    ? activeTabRaw
    : availableModes[0];

  const agencies = new Set(routes.map((r) => r.agency).filter(Boolean));
  const showAgency = agencies.size > 1;
  const searchable = SEARCHABLE.has(activeTab);
  const q = query.trim().toLowerCase();

  const selected = routes.filter((r) => selectedIds.has(r.id));
  const tabRoutes = routes.filter(
    (r) => r.routeType === activeTab && !selectedIds.has(r.id),
  );
  const filtered =
    searchable && q
      ? tabRoutes.filter(
          (r) =>
            r.routeNumber.toLowerCase().includes(q) ||
            r.direction.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q),
        )
      : tabRoutes;

  const colorOf = (r: RouteData) => colorMap.get(r.id) ?? r.color;

  return (
    <div className="browse">
      <div className="browse-controls">
        <div className="tab-bar-tabs" role="tablist" aria-label="Route type">
          {availableModes.map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={activeTab === mode}
              className={`tab${activeTab === mode ? " tab--active" : ""}`}
              onClick={() => {
                setActiveTab(mode);
                setQuery("");
              }}
            >
              {TAB_LABELS[mode]}
            </button>
          ))}
        </div>
        {searchable && (
          <div className="tab-search">
            <input
              type="search"
              placeholder="Search by number, street or direction"
              aria-label="Search routes"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="browse-list">
        {selected.length > 0 && (
          <section aria-label="Routes on the map">
            <div className="section-head">
              <h3 className="section-label">On the map · {selected.length}</h3>
              <button type="button" className="link-btn" onClick={onClearSelection}>
                Clear
              </button>
            </div>
            {selected.map((r) => (
              <RouteItem
                key={r.id}
                route={r}
                selected
                color={colorOf(r)}
                onToggle={onToggle}
                showAgency={showAgency}
              />
            ))}
          </section>
        )}
        <section aria-label={`All ${TAB_LABELS[activeTab]} routes`}>
          <h3 className="section-label">All {TAB_LABELS[activeTab].toLowerCase()} routes</h3>
          {searchable && q && filtered.length === 0 ? (
            <p className="no-results">No routes match &ldquo;{query}&rdquo;</p>
          ) : (
            filtered.map((r) => (
              <RouteItem
                key={r.id}
                route={r}
                selected={false}
                color={colorOf(r)}
                onToggle={onToggle}
                showAgency={showAgency}
              />
            ))
          )}
        </section>
        <div className="notice notice--info">
          <strong>Need to get somewhere?</strong>
          <p>
            <button type="button" className="link-btn" onClick={onPlan}>
              Plan a trip
            </button>{" "}
            to find routes between two places.
          </p>
        </div>
      </div>
    </div>
  );
}
