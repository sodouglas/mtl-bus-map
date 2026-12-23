import { useMemo, useState } from "react";
import { Marker, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import type { RouteData } from "../types";
import { sampleArrowPoints } from "../geometry";

interface Props {
  selectedRoutes: RouteData[];
}

export function RouteArrows({ selectedRoutes }: Props) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  // Every 500 m up close, and about every 60 px from afar, where they would hide the line.
  const spacing = Math.max(500, (60 * 40_075_000 * Math.cos((45 * Math.PI) / 180)) / (256 * 2 ** zoom));

  const arrowsByRoute = useMemo(
    () =>
      selectedRoutes.map((route) => ({
        id: route.id,
        points: sampleArrowPoints(route.path, spacing),
      })),
    [selectedRoutes, spacing],
  );

  return (
    <>
      {arrowsByRoute.map(({ id, points }) =>
        points.map((pt, i) => (
          <Marker
            key={`${id}-arrow-${i}`}
            position={[pt.lat, pt.lng]}
            interactive={false}
            icon={L.divIcon({
              className: "route-arrow-icon",
              html: `<div style="transform:rotate(${pt.angle - 90}deg)">&#x25B8;</div>`,
              iconSize: [14, 14],
              iconAnchor: [7, 7],
            })}
          />
        )),
      )}
    </>
  );
}
