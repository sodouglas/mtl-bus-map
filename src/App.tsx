import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type L from "leaflet";
import "./App.css";
import type { RouteData, SelectedLocation, NearestStop } from "./types";
import type { CityConfig } from "./cityConfig";
import { CITY_LIST, firstCity } from "./cityConfig";
import { RouteList } from "./components/RouteList";
import { SelectedRoutes } from "./components/SelectedRoutes";
import { MapView } from "./components/MapView";
import { LocationSearchPair } from "./components/LocationSearchPair";
import { MapDock } from "./components/MapDock";
import { Credits } from "./components/Credits";
import { distanceToPolyline, findClosestStop } from "./geometry";
import { reverseGeocode } from "./geocoding";
import { WelcomeModal } from "./components/WelcomeModal";
import { clearMiddle, showAt } from "./mapVisualLayout";
import { AppearanceButton } from "./live/Appearance";
import { CityPicker } from "./live/CityPicker";
import { useNow } from "./live/data";
import { Falling } from "./live/Falling";
import { PHONE, swipeable } from "./live/swipe";
import { useLooks, type Looks } from "./live/theme";
import { hashOf } from "./live/view";
import { CANT_LOCATE, keepLocating, type Following } from "./live/whereabouts";
import { WELCOME_DISMISSED_KEY, WELCOME_SLIDES } from "./welcomeSlides";

const DEFAULT_RADIUS = 200;
const CHOICES = CITY_LIST.map((c) => ({ id: c.live.id, name: c.name, agencies: c.agency }));

const SELECTION_PALETTE = [
  "#E63946",
  "#2A9D8F",
  "#7B2FF7",
  "#FF006E",
  "#06D6A0",
  "#3A86FF",
  "#FB5607",
  "#8338EC",
  "#00BBF9",
  "#F72585",
  "#B5793B",
  "#FF4CC3",
];

/** Apart from the page, because its clock ticks and the page's lists are long. */
function Appearance({ city, looks }: { city: CityConfig; looks: Looks }) {
  return <AppearanceButton city={city.live} now={useNow()} looks={looks} />;
}

export default function App() {
  const [city, setCity] = useState<CityConfig>(firstCity);
  const [routes, setRoutes] = useState<RouteData[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [origin, setOrigin] = useState<SelectedLocation | null>(null);
  const [destination, setDestination] = useState<SelectedLocation | null>(null);
  const [originRadius, setOriginRadius] = useState(DEFAULT_RADIUS);
  const [destinationRadius, setDestinationRadius] = useState(DEFAULT_RADIUS);
  const [showStops, setShowStops] = useState(false);
  /** The panel, folded to its count and the search. A phone starts that way, so the map comes first. */
  const [small, setSmall] = useState(() => window.matchMedia(PHONE).matches);
  const [pinModeActive, setPinModeActive] = useState(false);
  const [pinTarget, setPinTarget] = useState<"origin" | "destination">(
    "origin",
  );
  const [highlightedRouteIds, setHighlightedRouteIds] = useState<Set<string>>(
    new Set(),
  );
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [map, setMap] = useState<L.Map | null>(null);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [following, setFollowing] = useState<Following>("off");
  /** Ends the watch on the rider's location. */
  const watch = useRef<(() => void) | null>(null);
  const panel = useRef<HTMLElement>(null);
  const swipe = useRef<ReturnType<typeof swipeable> | null>(null);
  const looks = useLooks(city.live);

  useEffect(() => {
    if (!panel.current) return;
    const s = swipeable(panel.current, setSmall);
    swipe.current = s;
    return () => s.stop();
  }, []);

  const takeMap = useCallback((made: L.Map | null) => {
    setMap(made);
    // The city starts in the clear part of the map, not under the panel.
    if (made) showAt(made, made.getCenter(), clearMiddle(panel.current, false), { animate: false });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${import.meta.env.BASE_URL}${city.dataFile}`, {
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: RouteData[]) => {
        // Colours as on the signs: the schedule files' own differ for some lines.
        const { signs } = city.live;
        setRoutes(data.map((r) => ({ ...r, color: signs?.[r.color.toLowerCase()] ?? r.color })));
        setLoading(false);
      })
      .catch((err: Error) => {
        if (err.name === "AbortError") return;
        setError(err.message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [city]);

  useEffect(() => {
    if (loading || error) return;
    queueMicrotask(() => {
      try {
        if (!localStorage.getItem(WELCOME_DISMISSED_KEY)) {
          setWelcomeOpen(true);
        }
      } catch {
        /* private mode */
      }
    });
  }, [loading, error]);

  const dismissWelcome = useCallback(() => {
    try {
      localStorage.setItem(WELCOME_DISMISSED_KEY, "1");
    } catch {
      /* private mode */
    }
    setWelcomeOpen(false);
  }, []);

  function handleCityChange(next: CityConfig) {
    if (next.id === city.id) return;
    setLoading(true);
    setError(null);
    setCity(next);
    // So that a reload, or a shared address, opens the same city.
    history.replaceState(history.state, "", hashOf({ kind: "city" }, next.live));
    setRoutes([]);
    setSelectedIds(new Set());
    setOrigin(null);
    setDestination(null);
    setHighlightedRouteIds(new Set());
    setPinModeActive(false);
    setShowStops(false);
    stopLocating();
  }

  function show(lat: number, lng: number, zoom?: number) {
    if (map) showAt(map, [lat, lng], clearMiddle(panel.current, small), { zoom });
  }

  /** The location button: follow the rider, return to them after they looked elsewhere, or stop. */
  const follow = () =>
    new Promise<string | null>((done) => {
      if (!navigator.geolocation) return done(CANT_LOCATE);
      if (following === "on") {
        stopLocating();
        return done("Stopped following your location.");
      }
      setFollowing("on");
      if (following === "away") return done(null);
      let first = true;
      watch.current = keepLocating(({ latitude: lat, longitude: lng }) => {
        setUserLocation({ lat, lng });
        if (first) done("Following you. Drag the map to look around.");
        first = false;
      }, (message) => {
        stopLocating();
        done(message);
      });
    });

  function stopLocating() {
    watch.current?.();
    watch.current = null;
    setFollowing("off");
    setUserLocation(null);
  }

  useEffect(() => () => watch.current?.(), []);
  useEffect(() => {
    if (!map) return;
    const letGo = () => setFollowing((f) => (f === "on" ? "away" : f));
    map.on("dragstart", letGo);
    return () => void map.off("dragstart", letGo);
  }, [map]);
  useEffect(() => {
    if (!map || !userLocation || following !== "on") return;
    // Close enough to read the streets. Closer is the rider's choice.
    showAt(map, userLocation, clearMiddle(panel.current, small), { zoom: Math.max(15, map.getZoom()) });
  }, [map, userLocation, following, small]);

  useEffect(() => {
    if (!pinModeActive) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setPinModeActive(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pinModeActive]);

  function recomputeSelection(
    orig: SelectedLocation | null,
    dest: SelectedLocation | null,
    origRadius: number,
    destRadius: number,
  ) {
    if (!orig && !dest) {
      setSelectedIds(new Set());
      return;
    }

    let matchingIds: Set<string>;

    if (orig && dest) {
      const nearOrigin = new Set(
        routes
          .filter(
            (r) => distanceToPolyline(orig.lat, orig.lng, r.path) <= origRadius,
          )
          .map((r) => r.id),
      );
      matchingIds = new Set(
        routes
          .filter(
            (r) =>
              nearOrigin.has(r.id) &&
              distanceToPolyline(dest.lat, dest.lng, r.path) <= destRadius,
          )
          .map((r) => r.id),
      );
    } else {
      const loc = orig ?? dest!;
      const rad = orig ? origRadius : destRadius;
      matchingIds = new Set(
        routes
          .filter((r) => distanceToPolyline(loc.lat, loc.lng, r.path) <= rad)
          .map((r) => r.id),
      );
    }

    setSelectedIds(matchingIds);
  }

  function handleToggle(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleHighlightRoute(id: string | null) {
    if (id === null) {
      setHighlightedRouteIds(new Set());
    } else {
      setHighlightedRouteIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    }
  }

  function handleClearAll() {
    setSelectedIds(new Set());
    setOrigin(null);
    setDestination(null);
  }

  function handleOriginSelect(location: SelectedLocation) {
    setOrigin(location);
    recomputeSelection(location, destination, originRadius, destinationRadius);
    setPinModeActive(false);
    show(location.lat, location.lng);
  }

  function handleOriginClear() {
    setOrigin(null);
    recomputeSelection(null, destination, originRadius, destinationRadius);
  }

  function handleDestinationSelect(location: SelectedLocation) {
    setDestination(location);
    recomputeSelection(origin, location, originRadius, destinationRadius);
    setPinModeActive(false);
    show(location.lat, location.lng);
  }

  function handleDestinationClear() {
    setDestination(null);
    recomputeSelection(origin, null, originRadius, destinationRadius);
  }

  function handleOriginRadiusChange(r: number) {
    setOriginRadius(r);
    recomputeSelection(origin, destination, r, destinationRadius);
  }

  function handleDestinationRadiusChange(r: number) {
    setDestinationRadius(r);
    recomputeSelection(origin, destination, originRadius, r);
  }

  async function handlePinConfirm(lat: number, lng: number) {
    const target = pinTarget;
    const name = await reverseGeocode(lat, lng);
    const location: SelectedLocation = { displayName: name, lat, lng };
    if (target === "destination") {
      handleDestinationSelect(location);
    } else {
      handleOriginSelect(location);
    }
  }

  const colorMap = new Map<string, string>();
  let paletteIndex = 0;
  for (const id of selectedIds) {
    const route = routes.find((r) => r.id === id);
    if (route?.routeType === "metro") continue;
    colorMap.set(
      id,
      SELECTION_PALETTE[paletteIndex % SELECTION_PALETTE.length],
    );
    paletteIndex++;
  }

  const selectedRoutes = city.routeTypes.flatMap((mode) =>
    routes.filter((r) => r.routeType === mode && selectedIds.has(r.id)),
  );
  const showAgency = new Set(routes.map((r) => r.agency)).size > 1;
  const hasBothEndpoints = origin !== null && destination !== null;

  const nearestStops: NearestStop[] = [];
  for (const route of selectedRoutes) {
    if (!route.stops || route.stops.length === 0) continue;
    const routeColor = colorMap.get(route.id) ?? route.color;

    if (origin) {
      const idx = findClosestStop(origin.lat, origin.lng, route.stops);
      const stop = route.stops[idx];
      nearestStops.push({
        routeNumber: route.routeNumber,
        stopName: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        color: routeColor,
        endpoint: "origin",
      });
    }

    if (destination) {
      const idx = findClosestStop(
        destination.lat,
        destination.lng,
        route.stops,
      );
      const stop = route.stops[idx];
      nearestStops.push({
        routeNumber: route.routeNumber,
        stopName: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        color: routeColor,
        endpoint: "destination",
      });
    }
  }

  const count = selectedRoutes.length;
  const radius = origin ? originRadius : destinationRadius;
  const title = loading
    ? "Loading routes…"
    : hasBothEndpoints
      ? "No direct routes found"
      : origin || destination
        ? `No routes within ${radius} m`
        : "Find routes near a place";
  const { live } = city;
  const liveMap = `${import.meta.env.BASE_URL}${hashOf({ kind: "city" }, live)}`;
  const { sky } = looks;

  return (
    <div className="live routes" style={{ "--line-number": live.numbers.line, "--route-number": live.numbers.route } as CSSProperties}>
      <MapView
        key={city.id}
        selectedRoutes={selectedRoutes}
        colorMap={colorMap}
        highlightedRouteIds={highlightedRouteIds}
        onHighlightRoute={handleHighlightRoute}
        origin={origin}
        destination={destination}
        originRadius={originRadius}
        destinationRadius={destinationRadius}
        nearestStops={nearestStops}
        showStops={showStops}
        pinModeActive={pinModeActive}
        pinStyle={window.matchMedia(PHONE).matches ? "center" : "click"}
        onPinConfirm={handlePinConfirm}
        onPinCancel={() => setPinModeActive(false)}
        center={city.center}
        defaultZoom={city.defaultZoom}
        looks={looks}
        map={map}
        onMap={takeMap}
        userLocation={userLocation}
      />
      {sky && (sky.rain > 0 || sky.snow > 0) && <Falling rain={sky.rain} snow={sky.snow} dark={looks.theme === "dark"} />}
      <Credits city={city} />
      <header className="top">
        <a className="brand" href={liveMap} title="Routely home"><img src={`${import.meta.env.BASE_URL}logo_med.svg`} alt="" width="22" height="22" />Routely</a>
        <CityPicker cities={CHOICES} city={live.id} onPick={(id) => handleCityChange(CITY_LIST.find((c) => c.live.id === id)!)} />
        <Appearance city={city} looks={looks} />
      </header>
      <main className={`panel${small ? " panel--small" : ""}`} ref={panel}>
        <div className="grip" aria-hidden />
        <button type="button" className="fold" aria-expanded={!small} aria-label={small ? "Show all details" : "Show less"} title={small ? "Show all details" : "Show less"} onClick={() => swipe.current?.toggle()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 15 6-6 6 6" /></svg>
        </button>
        <div className="page">
          <h1 className={count ? "count" : undefined}>
            {count ? <><b>{count}</b> {hasBothEndpoints ? "connecting " : ""}route{count === 1 ? "" : "s"}{hasBothEndpoints ? "" : " selected"}</> : title}
          </h1>
          <LocationSearchPair
            key={city.id}
            origin={origin}
            destination={destination}
            originRadius={originRadius}
            destinationRadius={destinationRadius}
            onOriginSelect={handleOriginSelect}
            onOriginClear={handleOriginClear}
            onDestinationSelect={handleDestinationSelect}
            onDestinationClear={handleDestinationClear}
            onOriginRadiusChange={handleOriginRadiusChange}
            onDestinationRadiusChange={handleDestinationRadiusChange}
            pinModeActive={pinModeActive}
            pinTarget={pinTarget}
            onPinClick={(target) => {
              if (target) setPinTarget(target);
              setPinModeActive(target !== null);
              // Phones: the pin needs the map more than the lists.
              if (target && window.matchMedia(PHONE).matches) setSmall(true);
            }}
            bbox={city.bbox}
          />
          {error && <p className="note" role="alert">Couldn't load the routes ({error}). Reload the page to try again.</p>}
          {count > 0 && (
            <SelectedRoutes
              routes={selectedRoutes}
              highlightedRouteIds={highlightedRouteIds}
              colorMap={colorMap}
              onHighlightRoute={handleHighlightRoute}
              onClearAll={handleClearAll}
              showStops={showStops}
              onToggleShowStops={() => setShowStops((s) => !s)}
              showAgency={showAgency}
            />
          )}
          <RouteList
            key={`${city.id} list`}
            routes={routes}
            selectedIds={selectedIds}
            colorMap={colorMap}
            onToggle={handleToggle}
            showAgency={showAgency}
            modes={city.routeTypes}
          />
        </div>
      </main>
      <MapDock liveMap={liveMap} follow={follow} following={following} zoom={(by) => map?.setZoom(map.getZoom() + by)} onHelp={() => setWelcomeOpen(true)} />
      {welcomeOpen && <WelcomeModal slides={WELCOME_SLIDES} onDismiss={dismissWelcome} note="Map data © OpenStreetMap contributors" />}
    </div>
  );
}
