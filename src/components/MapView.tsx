import { useEffect, useRef } from "react";
import { MapContainer, Polyline, Tooltip, useMapEvents } from "react-leaflet";
import type L from "leaflet";
import type { Looks } from "../live/theme";
import type { RouteData, SelectedLocation, NearestStop } from "../types";
import { BaseMap } from "./BaseMap";
import { LocationMarker } from "./LocationMarker";
import { NearestStopMarkers } from "./NearestStopMarkers";
import { RouteBadge } from "./RouteBadge";
import { RouteArrows } from "./RouteArrows";
import { RouteStopMarkers } from "./RouteStopMarkers";
import { MapCenterPin } from "./MapCenterPin";
import { MapClickHandler } from "./MapClickHandler";
import { UserLocationDot } from "./UserLocationDot";

interface Props {
  selectedRoutes: RouteData[];
  colorMap: Map<string, string>;
  highlightedRouteIds?: Set<string>;
  onHighlightRoute?: (id: string | null) => void;
  origin?: SelectedLocation | null;
  destination?: SelectedLocation | null;
  originRadius?: number;
  destinationRadius?: number;
  nearestStops?: NearestStop[];
  showStops?: boolean;
  pinModeActive?: boolean;
  pinStyle?: "center" | "click";
  onPinConfirm?: (lat: number, lng: number) => void;
  onPinCancel?: () => void;
  center: [number, number];
  defaultZoom: number;
  looks: Looks;
  /** The map itself, once it exists. */
  map: L.Map | null;
  onMap: (map: L.Map | null) => void;
  /** Where the rider is, once they press the location button; shown as a dot on the map. */
  userLocation?: { lat: number; lng: number } | null;
}

/** The dark bed under a route, as on the live map. A bus route gets a thin edge instead. */
const CASING = {
  dark: { metro: "#101010", other: "#101010" },
  light: { metro: "#404040", other: "#ffffff" },
};
const ORIGIN_COLOR = "#3A86FF";
const DESTINATION_COLOR = "#E63946";

function cssId(id: string): string {
  return id.replace(/[^a-zA-Z0-9]/g, "-");
}

function ClearHighlightOnMapClick({
  onClear,
  skipRef,
}: {
  onClear: () => void;
  skipRef: React.RefObject<boolean>;
}) {
  useMapEvents({
    click: () => {
      if (skipRef.current) {
        skipRef.current = false;
        return;
      }
      onClear();
    },
  });
  return null;
}

export function MapView({
  selectedRoutes,
  colorMap,
  highlightedRouteIds = new Set(),
  onHighlightRoute,
  origin,
  destination,
  originRadius = 200,
  destinationRadius = 200,
  nearestStops = [],
  showStops,
  pinModeActive = false,
  pinStyle = "center",
  onPinConfirm,
  onPinCancel,
  center,
  defaultZoom,
  looks,
  map,
  onMap,
  userLocation = null,
}: Props) {
  const skipMapClick = useRef(false);

  useEffect(() => {
    const container = map?.getContainer();
    if (!container) return;

    if (highlightedRouteIds.size > 0) {
      container.querySelectorAll(".route-outline").forEach((el) => {
        (el as SVGElement).style.opacity = "0.15";
      });
      container.querySelectorAll(".route-fill").forEach((el) => {
        (el as SVGElement).style.opacity = "0.25";
      });
      for (const id of highlightedRouteIds) {
        container.querySelectorAll(`.route-${cssId(id)}`).forEach((el) => {
          (el as SVGElement).style.opacity = "";
        });
      }
    } else {
      container.querySelectorAll(".route-line").forEach((el) => {
        (el as SVGElement).style.opacity = "";
      });
    }
  }, [map, highlightedRouteIds, selectedRoutes]);

  function handleConfirm() {
    if (map && onPinConfirm) {
      const { lat, lng } = map.getCenter();
      onPinConfirm(lat, lng);
    }
  }

  return (
    <>
      <MapContainer
        ref={onMap}
        center={center}
        zoom={defaultZoom}
        className={`map${pinModeActive && pinStyle === "click" ? " map--pin" : ""}`}
        zoomControl={false}
        attributionControl={false}
      >
        <BaseMap theme={looks.theme} sky={looks.sky} />
        <ClearHighlightOnMapClick
          onClear={() => onHighlightRoute?.(null)}
          skipRef={skipMapClick}
        />
        {selectedRoutes.map((route) => {
          const isMetro = route.routeType === "metro";
          return (
            <Polyline
              key={`${route.id}-outline`}
              positions={route.path}
              pathOptions={{
                color: CASING[looks.theme][isMetro ? "metro" : "other"],
                weight: isMetro ? 11 : 7,
                opacity: 1,
              }}
              eventHandlers={{
                add: (e) => {
                  e.target
                    .getElement()
                    ?.classList.add(
                      "route-line",
                      "route-outline",
                      `route-${cssId(route.id)}`,
                    );
                },
              }}
            />
          );
        })}
        {selectedRoutes.map((route) => {
          const lineColor = colorMap.get(route.id) ?? route.color;
          const isMetro = route.routeType === "metro";
          return (
            <Polyline
              key={route.id}
              positions={route.path}
              pathOptions={{
                color: lineColor,
                weight: isMetro ? 5 : 4,
                opacity: 1,
              }}
              eventHandlers={{
                add: (e) => {
                  e.target
                    .getElement()
                    ?.classList.add(
                      "route-line",
                      "route-fill",
                      `route-${cssId(route.id)}`,
                    );
                },
                click: (e) => {
                  e.originalEvent.stopPropagation();
                  skipMapClick.current = true;
                  onHighlightRoute?.(route.id);
                },
              }}
            >
              <Tooltip sticky direction="top" className="tag tag--route">
                <RouteBadge route={route} /> {route.direction || route.name}
              </Tooltip>
            </Polyline>
          );
        })}
        <RouteArrows selectedRoutes={highlightedRouteIds.size ? selectedRoutes.filter((r) => highlightedRouteIds.has(r.id)) : selectedRoutes} />
        {showStops && (
          <RouteStopMarkers
            selectedRoutes={selectedRoutes}
            colorMap={colorMap}
          />
        )}
        {origin && (
          <LocationMarker
            location={origin}
            radius={originRadius}
            color={ORIGIN_COLOR}
          />
        )}
        {destination && (
          <LocationMarker
            location={destination}
            radius={destinationRadius}
            color={DESTINATION_COLOR}
          />
        )}
        {userLocation && (
          <UserLocationDot lat={userLocation.lat} lng={userLocation.lng} />
        )}
        {nearestStops.length > 0 && <NearestStopMarkers stops={nearestStops} />}
        {pinModeActive && pinStyle === "click" && onPinConfirm && (
          <MapClickHandler onPin={onPinConfirm} />
        )}
      </MapContainer>
      {pinModeActive &&
        pinStyle === "center" &&
        onPinConfirm &&
        onPinCancel && (
          <MapCenterPin onConfirm={handleConfirm} onCancel={onPinCancel} />
        )}
    </>
  );
}
