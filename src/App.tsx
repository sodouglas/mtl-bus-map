import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import "./App.css";
import type {
  FieldTarget,
  LocateState,
  NearestStop,
  RouteData,
  SelectedLocation,
} from "./types";
import type { CityConfig } from "./cityConfig";
import { CITY_LIST, DEFAULT_CITY } from "./cityConfig";
import { BrowsePanel } from "./components/BrowsePanel";
import { LocateCard } from "./components/LocateCard";
import { LocationForm } from "./components/LocationForm";
import { MapView } from "./components/MapView";
import type { MapFit } from "./components/MapView";
import { ModeSwitch } from "./components/ModeSwitch";
import type { PanelMode } from "./components/ModeSwitch";
import { PlanPanel } from "./components/PlanPanel";
import { WelcomeModal } from "./components/WelcomeModal";
import { reverseGeocode } from "./geocoding";
import { LocateError, requestPosition } from "./geolocation";
import type { Position } from "./geolocation";
import {
  DEFAULT_WALK,
  FEW_RESULTS,
  planMatches,
  routeDistances,
  shortName,
  suggestWiden,
} from "./planning";
import type { PlanInput } from "./planning";
import { assignRouteColors } from "./routeColors";
import { WELCOME_DISMISSED_KEY } from "./welcomeSlides";

const MOBILE_QUERY = "(max-width: 767px)";

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Bounds that contain every point, padded by `meters` on each side. */
function boundsAround(
  points: { lat: number; lng: number }[],
  meters: number,
): MapFit["bounds"] {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    const dLat = meters / 111_320;
    const dLng = meters / (111_320 * Math.cos((p.lat * Math.PI) / 180));
    minLat = Math.min(minLat, p.lat - dLat);
    maxLat = Math.max(maxLat, p.lat + dLat);
    minLng = Math.min(minLng, p.lng - dLng);
    maxLng = Math.max(maxLng, p.lng + dLng);
  }
  return [
    [minLat, minLng],
    [maxLat, maxLng],
  ];
}

export default function App() {
  const [city, setCity] = useState<CityConfig>(DEFAULT_CITY);
  const [routes, setRoutes] = useState<RouteData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<PanelMode>("plan");
  const [origin, setOrigin] = useState<SelectedLocation | null>(null);
  const [destination, setDestination] = useState<SelectedLocation | null>(null);
  const [originRadius, setOriginRadius] = useState(DEFAULT_WALK);
  const [destinationRadius, setDestinationRadius] = useState(DEFAULT_WALK);
  const [separateRadii, setSeparateRadii] = useState(false);
  const [nearOnly, setNearOnly] = useState<FieldTarget | null>(null);
  const [focusedRouteId, setFocusedRouteId] = useState<string | null>(null);
  const [editingInputs, setEditingInputs] = useState(false);

  const [browseIds, setBrowseIds] = useState<Set<string>>(new Set());
  const [highlightedRouteIds, setHighlightedRouteIds] = useState<Set<string>>(
    new Set(),
  );
  const [showStops, setShowStops] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pinModeActive, setPinModeActive] = useState(false);
  const [pinTarget, setPinTarget] = useState<FieldTarget>("origin");
  const [locate, setLocate] = useState<LocateState | null>(null);
  const [locatePrompt, setLocatePrompt] = useState<Position | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [mapFocus, setMapFocus] = useState<{
    token: number;
    lat: number;
    lng: number;
  } | null>(null);
  const [mapFit, setMapFit] = useState<MapFit | null>(null);
  const [userLocation, setUserLocation] = useState<Position | null>(null);

  const isMobile = useMediaQuery(MOBILE_QUERY);
  const locateToken = useRef(0);
  const fitToken = useRef(0);
  const pointTokens = useRef<Record<FieldTarget, number>>({
    origin: 0,
    destination: 0,
  });

  // ---- data loading ----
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
        setRoutes(data);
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

  // ---- derived plan data ----
  const modeRoutes = useMemo(
    () => routes.filter((r) => city.routeTypes.includes(r.routeType)),
    [routes, city],
  );
  const dOrigin = useMemo(() => routeDistances(modeRoutes, origin), [modeRoutes, origin]);
  const dDest = useMemo(() => routeDistances(modeRoutes, destination), [modeRoutes, destination]);

  const effOrigin = nearOnly === "destination" ? null : origin;
  const effDest = nearOnly === "origin" ? null : destination;

  const planInput = useMemo<PlanInput>(
    () => ({
      routes: modeRoutes,
      origin: effOrigin,
      destination: effDest,
      dOrigin,
      dDest,
    }),
    [modeRoutes, effOrigin, effDest, dOrigin, dDest],
  );

  const matches = useMemo(
    () => planMatches(planInput, originRadius, destinationRadius),
    [planInput, originRadius, destinationRadius],
  );

  const widen = useMemo(() => {
    if (!effOrigin && !effDest) return null;
    if (matches.length >= FEW_RESULTS) return null;
    return suggestWiden(planInput, originRadius, destinationRadius, matches.length);
  }, [planInput, effOrigin, effDest, matches.length, originRadius, destinationRadius]);

  const nearCounts = useMemo(() => {
    if (!(origin && destination) || nearOnly || matches.length > 0) {
      return { origin: 0, destination: 0 };
    }
    const base = { routes: modeRoutes, dOrigin, dDest };
    return {
      origin: planMatches({ ...base, origin, destination: null }, originRadius, destinationRadius).length,
      destination: planMatches({ ...base, origin: null, destination }, originRadius, destinationRadius).length,
    };
  }, [origin, destination, nearOnly, matches.length, modeRoutes, dOrigin, dDest, originRadius, destinationRadius]);

  const focusedMatch = useMemo(
    () => (focusedRouteId ? (matches.find((m) => m.route.id === focusedRouteId) ?? null) : null),
    [matches, focusedRouteId],
  );

  // ---- what the map shows ----
  const selectedRoutes = useMemo(
    () =>
      mode === "plan"
        ? matches.map((m) => m.route)
        : modeRoutes.filter((r) => browseIds.has(r.id)),
    [mode, matches, modeRoutes, browseIds],
  );
  const colorMap = useMemo(() => assignRouteColors(selectedRoutes), [selectedRoutes]);

  const mapHighlight = useMemo(
    () =>
      mode === "plan" && focusedMatch
        ? new Set([focusedMatch.route.id])
        : highlightedRouteIds,
    [mode, focusedMatch, highlightedRouteIds],
  );

  const stopRoutes = useMemo(
    () =>
      showStops
        ? selectedRoutes
        : mode === "plan" && focusedMatch
          ? [focusedMatch.route]
          : [],
    [showStops, selectedRoutes, mode, focusedMatch],
  );

  const nearestStops = useMemo<NearestStop[]>(() => {
    if (mode !== "plan") return [];
    const list = focusedMatch ? [focusedMatch] : matches;
    const out: NearestStop[] = [];
    for (const m of list) {
      const color = colorMap.get(m.route.id) ?? m.route.color;
      if (m.boardStop) {
        out.push({
          routeNumber: m.route.routeNumber,
          stopName: m.boardStop.name,
          lat: m.boardStop.lat,
          lng: m.boardStop.lng,
          color,
          endpoint: effOrigin ? "origin" : "destination",
        });
      }
      if (m.exitStop) {
        out.push({
          routeNumber: m.route.routeNumber,
          stopName: m.exitStop.name,
          lat: m.exitStop.lat,
          lng: m.exitStop.lng,
          color,
          endpoint: "destination",
        });
      }
    }
    return out;
  }, [mode, matches, focusedMatch, colorMap, effOrigin]);

  const agencyCount = new Set(matches.map((m) => m.route.agency).filter(Boolean)).size;

  // ---- map helpers ----
  function requestMapFocus(lat: number, lng: number) {
    setMapFocus((prev) => ({ token: (prev?.token ?? 0) + 1, lat, lng }));
  }

  function requestFit(points: { lat: number; lng: number }[], meters: number) {
    if (points.length === 0) return;
    setMapFit({ token: ++fitToken.current, bounds: boundsAround(points, meters) });
  }

  function fitTrip(o: SelectedLocation, d: SelectedLocation) {
    requestFit([o, d], Math.max(originRadius, destinationRadius) + 60);
  }

  // ---- keyboard ----
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (pinModeActive) {
        setPinModeActive(false);
        if (isMobile) setSidebarOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinModeActive, isMobile]);

  // ---- locations ----
  function resetResultsView() {
    setNearOnly(null);
    setFocusedRouteId(null);
    setHighlightedRouteIds(new Set());
  }

  function setPoint(
    target: FieldTarget,
    loc: SelectedLocation,
    opts: { focus?: boolean; fit?: boolean } = {},
  ) {
    const { focus = true, fit = true } = opts;
    if (target === "origin") setOrigin(loc);
    else setDestination(loc);
    resetResultsView();
    setLocate((prev) => (prev?.target === target ? null : prev));
    const other = target === "origin" ? destination : origin;
    if (other) {
      setEditingInputs(false);
      if (fit) {
        if (target === "origin") fitTrip(loc, other);
        else fitTrip(other, loc);
      }
    } else if (focus) {
      requestMapFocus(loc.lat, loc.lng);
    }
  }

  /** Looks up an address for a point and updates its name when it comes back. */
  function refineName(target: FieldTarget, loc: SelectedLocation) {
    const token = ++pointTokens.current[target];
    reverseGeocode(loc.lat, loc.lng).then((name) => {
      if (token !== pointTokens.current[target] || name === "Pinned location") return;
      const update = (prev: SelectedLocation | null) => {
        if (!prev || prev.lat !== loc.lat || prev.lng !== loc.lng) return prev;
        if (prev.kind === "current") {
          return { ...prev, subtitle: `Near ${shortName(name)} · ±${prev.accuracy ?? 0} m` };
        }
        return { ...prev, displayName: name };
      };
      if (target === "origin") setOrigin(update);
      else setDestination(update);
    });
  }

  function handleSelect(target: FieldTarget, loc: SelectedLocation) {
    pointTokens.current[target]++;
    setPoint(target, loc);
  }

  function handleClear(target: FieldTarget) {
    pointTokens.current[target]++;
    if (target === "origin") setOrigin(null);
    else setDestination(null);
    resetResultsView();
  }

  function handleClearAll() {
    pointTokens.current.origin++;
    pointTokens.current.destination++;
    setOrigin(null);
    setDestination(null);
    resetResultsView();
    setLocate(null);
    setEditingInputs(false);
  }

  function handleSwap() {
    pointTokens.current.origin++;
    pointTokens.current.destination++;
    setOrigin(destination);
    setDestination(origin);
    setOriginRadius(destinationRadius);
    setDestinationRadius(originRadius);
    resetResultsView();
    if (origin && destination) fitTrip(destination, origin);
  }

  function applyCurrent(target: FieldTarget, pos: Position) {
    const loc: SelectedLocation = {
      displayName: "Current location",
      lat: pos.lat,
      lng: pos.lng,
      kind: "current",
      accuracy: pos.accuracy,
      subtitle: `±${pos.accuracy} m`,
    };
    setUserLocation(pos);
    setPoint(target, loc);
    refineName(target, loc);
  }

  function handleUseMyLocation(target: FieldTarget) {
    const token = ++locateToken.current;
    setPinModeActive(false);
    setLocatePrompt(null);
    setLocate({ target, status: "loading" });
    requestPosition()
      .then((pos) => {
        if (token !== locateToken.current) return;
        applyCurrent(target, pos);
      })
      .catch((err: unknown) => {
        if (token !== locateToken.current) return;
        const reason = err instanceof LocateError ? err.reason : "unavailable";
        setLocate({ target, status: "error", reason });
      });
  }

  function handleCancelLocate() {
    locateToken.current++;
    setLocate(null);
  }

  function handleChooseOnMap(target: FieldTarget) {
    locateToken.current++;
    setLocate(null);
    setLocatePrompt(null);
    setPinTarget(target);
    setPinModeActive(true);
    if (isMobile) setSidebarOpen(false);
  }

  function handleCancelPick() {
    setPinModeActive(false);
    if (isMobile) setSidebarOpen(true);
  }

  function handlePinConfirm(lat: number, lng: number) {
    const loc: SelectedLocation = { displayName: "Pinned location", lat, lng, kind: "pin" };
    setPinModeActive(false);
    if (isMobile) setSidebarOpen(true);
    setPoint(pinTarget, loc);
    refineName(pinTarget, loc);
  }

  function handleMovePoint(target: FieldTarget, lat: number, lng: number) {
    const loc: SelectedLocation = { displayName: "Pinned location", lat, lng, kind: "pin" };
    setPoint(target, loc, { focus: false, fit: false });
    refineName(target, loc);
  }

  function handleUserLocation(lat: number, lng: number, accuracy: number) {
    const pos = { lat, lng, accuracy };
    setUserLocation(pos);
    setLocatePrompt(pos);
  }

  function handleLocatePromptUse(target: FieldTarget) {
    if (!locatePrompt) return;
    applyCurrent(target, locatePrompt);
    setLocatePrompt(null);
    if (mode !== "plan") handleModeChange("plan");
  }

  // ---- radii ----
  function handleWiden(radius: number) {
    setOriginRadius(radius);
    setDestinationRadius(radius);
    setSeparateRadii(false);
  }

  // ---- routes ----
  function handleFocusRoute(id: string | null) {
    setFocusedRouteId(id);
    setHighlightedRouteIds(new Set());
    if (id) {
      const m = matches.find((x) => x.route.id === id);
      if (!m) return;
      const pts: { lat: number; lng: number }[] = [];
      if (effOrigin) pts.push(effOrigin);
      if (effDest) pts.push(effDest);
      if (m.boardStop) pts.push(m.boardStop);
      if (m.exitStop) pts.push(m.exitStop);
      requestFit(pts, 80);
    } else if (origin && destination && !nearOnly) {
      fitTrip(origin, destination);
    }
  }

  function handleNearOnly(target: FieldTarget | null) {
    setNearOnly(target);
    setFocusedRouteId(null);
    const loc = target === "origin" ? origin : target === "destination" ? destination : null;
    if (loc) requestFit([loc], Math.max(originRadius, destinationRadius) + 200);
    else if (origin && destination) fitTrip(origin, destination);
  }

  function handleToggleBrowse(id: string) {
    if (!browseIds.has(id)) {
      const route = modeRoutes.find((r) => r.id === id);
      if (route && route.path.length > 0) {
        const step = Math.max(1, Math.floor(route.path.length / 40));
        const pts = route.path
          .filter((_, i) => i % step === 0)
          .map(([lat, lng]) => ({ lat, lng }));
        requestFit(pts, 0);
      }
    }
    setBrowseIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleMapHighlight(id: string | null) {
    if (mode === "plan") {
      if (id) handleFocusRoute(id);
      return;
    }
    setHighlightedRouteIds((prev) => {
      if (id === null) return new Set();
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleModeChange(next: PanelMode) {
    setMode(next);
    setFocusedRouteId(null);
    setHighlightedRouteIds(new Set());
    setPinModeActive(false);
    setLocate(null);
    if (next === "plan" && origin && destination && !nearOnly) fitTrip(origin, destination);
  }

  function handleCityChange(next: CityConfig) {
    if (next.id === city.id) return;
    setLoading(true);
    setError(null);
    setCity(next);
    setRoutes([]);
    setBrowseIds(new Set());
    setOrigin(null);
    setDestination(null);
    resetResultsView();
    setPinModeActive(false);
    setShowStops(false);
    setMapFocus(null);
    setMapFit(null);
    setUserLocation(null);
    setLocate(null);
    setLocatePrompt(null);
    setEditingInputs(false);
  }

  function dismissWelcome() {
    try {
      localStorage.setItem(WELCOME_DISMISSED_KEY, "1");
    } catch {
      /* private mode */
    }
    setWelcomeOpen(false);
  }

  if (loading) {
    return <div className="loading-overlay">Loading route data…</div>;
  }

  if (error) {
    return (
      <div className="error-overlay">
        Failed to load routes: {error}
        <br />
        <small>
          Run `npm run process-gtfs` first to generate the data file.
        </small>
      </div>
    );
  }

  const planActive = mode === "plan";
  const routeCount = selectedRoutes.length;
  const pickLabel = pinTarget === "origin" ? "start point" : "destination";

  return (
    <div className="app">
      <div
        className={`map-wrapper${pinModeActive ? ` map-wrapper--pin-mode map-wrapper--pick-${pinTarget}` : ""}`}
      >
        <MapView
          key={city.id}
          selectedRoutes={selectedRoutes}
          stopRoutes={stopRoutes}
          colorMap={colorMap}
          highlightedRouteIds={mapHighlight}
          onHighlightRoute={handleMapHighlight}
          origin={planActive ? origin : null}
          destination={planActive ? destination : null}
          originRadius={originRadius}
          destinationRadius={destinationRadius}
          nearestStops={nearestStops}
          pinModeActive={pinModeActive}
          pinTarget={pinTarget}
          pinStyle={isMobile ? "center" : "click"}
          onPinConfirm={handlePinConfirm}
          onPinCancel={handleCancelPick}
          onMovePoint={handleMovePoint}
          center={city.center}
          defaultZoom={city.defaultZoom}
          sidebarOpen={sidebarOpen}
          mapFocus={mapFocus}
          fit={mapFit}
          userLocation={userLocation}
          onUserLocation={handleUserLocation}
        />
      </div>

      <aside className={`sidebar${sidebarOpen ? "" : " sidebar--minimized"}`}>
        <div className="sidebar-header">
          <button
            className="sidebar-toggle"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label={sidebarOpen ? "Minimize panel" : "Expand panel"}
            title={sidebarOpen ? "Minimize panel" : "Expand panel"}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <rect x="1.5" y="1.5" width="15" height="15" rx="3" />
              <line x1="7" y1="1.5" x2="7" y2="16.5" />
            </svg>
          </button>
          <span
            className={`sidebar-badge-count${routeCount > 0 ? " sidebar-badge-count--has-selection" : ""}`}
          >
            {`${routeCount} route${routeCount !== 1 ? "s" : ""}`}
          </span>
          <div className="city-switcher">
            {CITY_LIST.map((c) => (
              <button
                key={c.id}
                className={`city-switcher-btn${c.id === city.id ? " city-switcher-btn--active" : ""}`}
                onClick={() => handleCityChange(c)}
              >
                {c.name}
              </button>
            ))}
          </div>
          {sidebarOpen && (
            <button
              type="button"
              className="sidebar-header-logo-btn"
              onClick={() => setWelcomeOpen(true)}
              title="Open welcome tour"
              aria-label="Open welcome tour"
            >
              <img
                src={`${import.meta.env.BASE_URL}logo_med.svg`}
                alt="Routely"
                className="sidebar-header-logo"
              />
            </button>
          )}
        </div>
        {sidebarOpen && (
          <div className="sidebar-body">
            <ModeSwitch mode={mode} onChange={handleModeChange} />
            <div className="sidebar-scroll">
              {planActive ? (
                <PlanPanel
                  origin={origin}
                  destination={destination}
                  originRadius={originRadius}
                  destinationRadius={destinationRadius}
                  separateRadii={separateRadii}
                  onSeparateRadiiChange={setSeparateRadii}
                  onOriginRadius={setOriginRadius}
                  onDestinationRadius={setDestinationRadius}
                  matches={matches}
                  colorMap={colorMap}
                  showAgency={agencyCount > 1}
                  widen={widen}
                  nearCounts={nearCounts}
                  nearOnly={nearOnly}
                  onNearOnly={handleNearOnly}
                  onWiden={handleWiden}
                  focusedRouteId={focusedMatch ? focusedMatch.route.id : null}
                  onFocusRoute={handleFocusRoute}
                  compactInputs={isMobile && !editingInputs && !!(origin && destination)}
                  onEditInputs={() => setEditingInputs(true)}
                  onClear={handleClearAll}
                  onBrowse={() => handleModeChange("browse")}
                  showStops={showStops}
                  onToggleShowStops={() => setShowStops((s) => !s)}
                  locationForm={
                    <LocationForm
                      origin={origin}
                      destination={destination}
                      bbox={city.bbox}
                      locate={locate}
                      pinModeActive={pinModeActive}
                      pinTarget={pinTarget}
                      onSelect={handleSelect}
                      onClear={handleClear}
                      onSwap={handleSwap}
                      onUseMyLocation={handleUseMyLocation}
                      onChooseOnMap={handleChooseOnMap}
                      onCancelLocate={handleCancelLocate}
                      onCancelPick={handleCancelPick}
                    />
                  }
                />
              ) : (
                <BrowsePanel
                  routes={modeRoutes}
                  selectedIds={browseIds}
                  colorMap={colorMap}
                  onToggle={handleToggleBrowse}
                  onClearSelection={() => setBrowseIds(new Set())}
                  onPlan={() => handleModeChange("plan")}
                  availableModes={city.routeTypes}
                />
              )}
            </div>
          </div>
        )}
      </aside>

      {pinModeActive && !isMobile && (
        <div className="map-pick-banner" role="status">
          <span>Click the map to set your {pickLabel}</span>
          <button type="button" className="map-pick-banner-cancel" onClick={handleCancelPick}>
            Cancel · Esc
          </button>
        </div>
      )}

      {locatePrompt && !pinModeActive && (
        <LocateCard
          lat={locatePrompt.lat}
          lng={locatePrompt.lng}
          onUse={handleLocatePromptUse}
          onDismiss={() => setLocatePrompt(null)}
        />
      )}

      {welcomeOpen ? <WelcomeModal onDismiss={dismissWelcome} /> : null}
    </div>
  );
}
