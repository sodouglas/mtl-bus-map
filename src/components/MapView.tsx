import { useCallback, useEffect, useRef, useState } from "react";
import {
  MapContainer,
  Marker,
  TileLayer,
  Polyline,
  Tooltip,
  ZoomControl,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import { flyLatLngToVisualCenter, getVisibleInsets } from "../mapVisualLayout";
import { reverseGeocode } from "../geocoding";
import { requestPosition } from "../geolocation";
import type {
  FieldTarget,
  RouteData,
  SelectedLocation,
  NearestStop,
} from "../types";
import { LocationMarker } from "./LocationMarker";
import { NearestStopMarkers } from "./NearestStopMarkers";
import { RouteArrows } from "./RouteArrows";
import { RouteStopMarkers } from "./RouteStopMarkers";
import { MapCenterPin } from "./MapCenterPin";
import { MapClickHandler } from "./MapClickHandler";
import { LocateButton } from "./LocateButton";
import { UserLocationDot } from "./UserLocationDot";

export interface MapFit {
  token: number;
  bounds: [[number, number], [number, number]];
}

interface Props {
  selectedRoutes: RouteData[];
  /** Routes whose stops are drawn on the map. */
  stopRoutes: RouteData[];
  colorMap: Map<string, string>;
  highlightedRouteIds?: Set<string>;
  onHighlightRoute?: (id: string | null) => void;
  origin?: SelectedLocation | null;
  destination?: SelectedLocation | null;
  originRadius?: number;
  destinationRadius?: number;
  nearestStops?: NearestStop[];
  pinModeActive?: boolean;
  pinTarget?: FieldTarget;
  pinStyle?: "center" | "click";
  onPinConfirm?: (lat: number, lng: number) => void;
  onPinCancel?: () => void;
  onMovePoint?: (target: FieldTarget, lat: number, lng: number) => void;
  center: [number, number];
  defaultZoom: number;
  sidebarOpen?: boolean;
  /** Bumps when the user picks a location (search or pin) so the map recenters. */
  mapFocus?: { token: number; lat: number; lng: number } | null;
  /** Bumps when the map should zoom to show a set of points or a route. */
  fit?: MapFit | null;
  /** Last GPS fix from the locate control; shown as a dot on the map. */
  userLocation?: { lat: number; lng: number; accuracy?: number } | null;
  onUserLocation?: (lat: number, lng: number, accuracy: number) => void;
}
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

const ghostIcon = L.divIcon({
  className: "pick-ghost-icon",
  html: '<svg width="28" height="36" viewBox="0 0 28 36" fill="none" aria-hidden="true"><path d="M14 0C6.268 0 0 6.268 0 14c0 9.333 14 22 14 22s14-12.667 14-22C28 6.268 21.732 0 14 0z" fill="currentColor"/><circle cx="14" cy="14" r="5" fill="white"/></svg>',
  iconSize: [28, 36],
  iconAnchor: [14, 36],
});

/** Ghost pin that follows the cursor while picking a point on desktop. */
function PickGhost() {
  const [pos, setPos] = useState<L.LatLng | null>(null);
  useMapEvents({
    mousemove: (e) => setPos(e.latlng),
    mouseout: () => setPos(null),
  });
  if (!pos) return null;
  return <Marker position={pos} icon={ghostIcon} interactive={false} zIndexOffset={2000} />;
}

/** Reverse-geocodes the map centre after each move while the centre pin is shown. */
function CenterAddress({ onAddress }: { onAddress: (name: string | null) => void }) {
  const map = useMap();
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (timer) clearTimeout(timer);
      onAddress(null);
      timer = setTimeout(async () => {
        const c = map.getCenter();
        const name = await reverseGeocode(c.lat, c.lng);
        if (!cancelled) onAddress(name);
      }, 450);
    };
    update();
    map.on("moveend", update);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      map.off("moveend", update);
    };
  }, [map, onAddress]);
  return null;
}

export function MapView({
  selectedRoutes,
  stopRoutes,
  colorMap,
  highlightedRouteIds = new Set(),
  onHighlightRoute,
  origin,
  destination,
  originRadius = 200,
  destinationRadius = 200,
  nearestStops = [],
  pinModeActive = false,
  pinTarget = "origin",
  pinStyle = "center",
  onPinConfirm,
  onPinCancel,
  onMovePoint,
  center,
  defaultZoom,
  sidebarOpen = true,
  mapFocus = null,
  fit = null,
  userLocation = null,
  onUserLocation,
}: Props) {
  const mapRef = useRef<L.Map | null>(null);
  const skipMapClick = useRef(false);
  const lastFocusToken = useRef(0);
  const lastFitToken = useRef(0);
  const [centerAddress, setCenterAddress] = useState<string | null>(null);
  const handleCenterAddress = useCallback((n: string | null) => setCenterAddress(n), []);

  useEffect(() => {
    const container = mapRef.current?.getContainer();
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
  }, [highlightedRouteIds, selectedRoutes]);

  useEffect(() => {
    if (!mapFocus || mapFocus.token === lastFocusToken.current) return;
    lastFocusToken.current = mapFocus.token;
    const map = mapRef.current;
    if (!map) return;
    const desktop = window.matchMedia("(min-width: 768px)").matches;
    flyLatLngToVisualCenter(
      map,
      [mapFocus.lat, mapFocus.lng],
      map.getZoom(),
      {
        width: window.innerWidth,
        height: window.innerHeight,
        desktop,
        sidebarOpen,
      },
    );
  }, [mapFocus, sidebarOpen]);

  useEffect(() => {
    if (!fit || fit.token === lastFitToken.current) return;
    lastFitToken.current = fit.token;
    const map = mapRef.current;
    if (!map) return;
    const ins = getVisibleInsets();
    map.fitBounds(fit.bounds, {
      paddingTopLeft: [ins.left, ins.top],
      paddingBottomRight: [ins.right, ins.bottom],
      maxZoom: 16,
      animate: true,
      duration: 0.5,
    });
  }, [fit]);

  function handleConfirm() {
    if (mapRef.current && onPinConfirm) {
      const { lat, lng } = mapRef.current.getCenter();
      onPinConfirm(lat, lng);
    }
  }

  function handleLocateInPick() {
    requestPosition()
      .then((pos) => mapRef.current?.flyTo([pos.lat, pos.lng], 16, { duration: 0.6 }))
      .catch(() => {
        /* the map control already explains failures; stay quiet here */
      });
  }

  const centerPinActive = pinModeActive && pinStyle === "center" && !!onPinConfirm && !!onPinCancel;

  return (
    <>
      <MapContainer
        ref={mapRef}
        center={center}
        zoom={defaultZoom}
        className="map-container"
        zoomControl={false}
      >
        <ZoomControl position="topright" />
        <LocateButton
          sidebarOpen={sidebarOpen}
          onUserLocation={onUserLocation}
        />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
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
                color: "#222",
                weight: isMetro ? 10 : 7,
                opacity: 0.6,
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
                weight: isMetro ? 7 : 5,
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
              <Tooltip sticky direction="top" className="route-tooltip">
                <span className="route-tooltip-dot" style={{ background: lineColor }} />
                <strong>{route.routeNumber}</strong>
                {route.direction ? ` – ${route.direction}` : ""}
              </Tooltip>
            </Polyline>
          );
        })}
        <RouteArrows selectedRoutes={selectedRoutes} colorMap={colorMap} />
        {stopRoutes.length > 0 && (
          <RouteStopMarkers selectedRoutes={stopRoutes} colorMap={colorMap} />
        )}
        {origin && (
          <LocationMarker
            location={origin}
            radius={originRadius}
            color={ORIGIN_COLOR}
            label="Start point"
            onMove={onMovePoint ? (lat, lng) => onMovePoint("origin", lat, lng) : undefined}
          />
        )}
        {destination && (
          <LocationMarker
            location={destination}
            radius={destinationRadius}
            color={DESTINATION_COLOR}
            label="Destination"
            onMove={onMovePoint ? (lat, lng) => onMovePoint("destination", lat, lng) : undefined}
          />
        )}
        {userLocation && (
          <UserLocationDot
            lat={userLocation.lat}
            lng={userLocation.lng}
            accuracy={userLocation.accuracy}
          />
        )}
        {nearestStops.length > 0 && <NearestStopMarkers stops={nearestStops} />}
        {pinModeActive && pinStyle === "click" && onPinConfirm && (
          <>
            <MapClickHandler onPin={onPinConfirm} />
            <PickGhost />
          </>
        )}
        {centerPinActive && <CenterAddress onAddress={handleCenterAddress} />}
      </MapContainer>
      {centerPinActive && (
        <MapCenterPin
          target={pinTarget}
          address={centerAddress}
          onConfirm={handleConfirm}
          onCancel={onPinCancel!}
          onLocate={handleLocateInPick}
        />
      )}
    </>
  );
}
