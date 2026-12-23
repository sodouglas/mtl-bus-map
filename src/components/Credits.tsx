import type { CityConfig } from "../cityConfig";

/** Folded into its "i" until pressed, like the live map's, whose styles it borrows. The intro names OpenStreetMap too. */
export function Credits({ city }: { city: CityConfig }) {
  return (
    <div className="credits maplibregl-ctrl-bottom-right">
      <details className="maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact" onToggle={(e) => e.currentTarget.classList.toggle("maplibregl-compact-show", e.currentTarget.open)}>
        <summary className="maplibregl-ctrl-attrib-button" title="Map credits" aria-label="Map credits" />
        <div className="maplibregl-ctrl-attrib-inner">
          <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>{" "}
          <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a>{" "}
          Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> | {city.live.credit}
        </div>
      </details>
    </div>
  );
}
