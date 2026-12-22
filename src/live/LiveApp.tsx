import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Mode, NetworkRoute, Snapshot, StopRow, VehicleRow } from "../../shared/liveTypes";
import { WelcomeModal } from "../components/WelcomeModal";
import type { City } from "./cities";
import { loadNetwork, loadStops, useFeeds, useLives, useLoaded, useNow } from "./data";
import { LIVE_SLIDES, liveIntroSeen, rememberLiveIntro } from "./introSlides";
import { findGaps, metres, type Live } from "./motion";
import { CityPanel, RoutePanel, StopPanel, TripPanel, type Me } from "./panels";
import { Scene, type Camera, type Focus } from "./scene";
import { go, parseCity, parseView, type View } from "./view";

const NO_ROUTES: NetworkRoute[] = [];
const NO_STOPS: StopRow[] = [];
const NO_LIVES: Live[] = [];

export function LiveApp() {
  const [city, setCity] = useState(() => parseCity(location.hash));
  useEffect(() => {
    const read = () => setCity(parseCity(location.hash));
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  // A new city is a new map, so nothing from the old one can linger.
  return <CityApp key={city.id} city={city} />;
}

function CityApp({ city }: { city: City }) {
  const [view, setView] = useState<View>(() => parseView(location.hash));
  useEffect(() => {
    const read = () => setView(parseView(location.hash));
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);

  const network = useLoaded(loadNetwork, city);
  const stopFile = useLoaded(loadStops, city);
  const routes = network.value?.routes ?? NO_ROUTES;
  const stops = stopFile.value ?? NO_STOPS;
  const routeById = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops.map((s) => [s[0], s])), [stops]);

  const [me, setMe] = useState<Me | null>(null);
  const [hidden, setHidden] = useState<Set<Mode>>(new Set());
  const [camera, setCamera] = useState<Camera>("free");
  const now = useNow();
  // Shared links to a route, stop or trip go straight to the content.
  const [intro, setIntro] = useState(() => city.live && view.kind === "city" && !liveIntroSeen());
  const closeIntro = useCallback(() => {
    rememberLiveIntro();
    setIntro(false);
  }, []);

  // Which routes this view needs, and so which feeds to ask for.
  const ids =
    view.kind === "city" ? city.trains
    : view.kind === "stop" ? (stopById.get(view.stop)?.[4] ?? []).join(" ")
    : view.route;
  const paths = !city.live ? "" : [...new Set(["/vehicles", ...ids.split(" ").filter(Boolean).map((id) => (id.startsWith("S") ? "/subway" : `/route/${id}`))])].join(" ");
  const feeds = useFeeds(paths);
  const { lives, ready } = useLives(city, ids, feeds, now);

  const box = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  useEffect(() => {
    const s = new Scene(box.current!, city);
    s.onCamera = setCamera;
    s.onPick = (p) => go("stop" in p ? { kind: "stop", stop: p.stop } : { kind: "trip", route: p.route, trip: p.trip, stop: null });
    // Handing React an object that wraps a WebGL map: it can only exist after mount.
    setScene(s);
    return () => s.destroy();
  }, [city]);

  useEffect(() => scene?.setNetwork(routes), [scene, routes]);
  useEffect(() => scene?.setStops(stops), [scene, stops]);
  useEffect(() => scene?.setMe(me), [scene, me]);
  useEffect(() => scene?.setHiddenModes(hidden), [scene, hidden]);

  const vehicles = feeds.data["/vehicles"] as Snapshot<VehicleRow> | undefined;
  useEffect(() => {
    if (scene && vehicles && routes.length) scene.setVehicles(vehicles.rows, new Map(routes.map((r) => [r.id, r.mode])));
  }, [scene, vehicles, routes]);
  useEffect(() => {
    if (view.kind !== "city") return;
    scene?.setTrains([...lives].flatMap(([id, list]) => list.map((live) => ({ route: id, live, color: routeById.get(id)?.color ?? "#888" }))));
  }, [scene, view.kind, lives, routeById]);

  const routeId = view.kind === "route" || view.kind === "trip" ? view.route : null;
  const route = routeId ? (routeById.get(routeId) ?? null) : null;
  const routeLives = (routeId && lives.get(routeId)) || NO_LIVES;
  const dir = view.kind === "route" ? view.dir : null;
  const trip = view.kind === "trip" ? (routeLives.find((v) => v.trip === view.trip) ?? null) : null;
  const stopId = view.kind === "stop" || view.kind === "trip" ? view.stop : null;

  const sameWay = useMemo(() => {
    const d = dir ?? trip?.pattern.dir;
    return d === undefined ? NO_LIVES : routeLives.filter((v) => v.pattern.dir === d);
  }, [routeLives, dir, trip]);
  const feedTime = !city.live ? Math.floor(now / 30) * 30 : routeId ? feeds.data[routeId.startsWith("S") ? "/subway" : `/route/${routeId}`]?.t : undefined;
  const gaps = useMemo(() => (dir === null || !feedTime ? [] : findGaps(sameWay, feedTime)), [sameWay, dir, feedTime]);

  // The rider's stop: the one in the URL, or the vehicle's next one.
  const target = trip ? (stopId ?? trip.pattern.stops[trip.pattern.seqs.indexOf((trip.calls.find((c) => c[1] > now) ?? trip.calls[trip.calls.length - 1])[0])]) : null;

  useEffect(() => {
    if (!scene) return;
    if (!route || (view.kind === "trip" && !trip)) {
      const s = stopId ? stopById.get(stopId) : undefined;
      return scene.setFocus(null, s ? [s] : []);
    }
    const i = trip && target ? trip.pattern.stops.indexOf(target) : -1;
    const focus: Focus = { route, lives: sameWay, gaps, trip, stopAt: trip && i >= 0 ? trip.pattern.dist[i] : null, stop: (target && stopById.get(target)) || null };
    const shownStops = trip ? trip.pattern.stops : [...new Set(sameWay.flatMap((v) => v.pattern.stops))];
    scene.setFocus(focus, shownStops.map((id) => stopById.get(id)).filter((s) => s !== undefined));
  }, [scene, view.kind, route, sameWay, gaps, trip, target, stopId, stopById]);

  // Move the camera only when the view changes, not on every data refresh.
  const place = view.kind === "city" ? "city" : view.kind === "route" ? `route ${view.route}` : view.kind === "stop" ? `stop ${view.stop}` : `trip ${view.trip} ${view.stop}`;
  const canPlace = view.kind === "city" || (view.kind === "route" ? !!route : view.kind === "stop" ? stopById.has(view.stop) : !!trip);
  useEffect(() => {
    if (!scene || !canPlace) return;
    const [kind, id] = place.split(" ");
    if (kind === "city") scene.showCity();
    else if (kind === "route") scene.showRoute(routeById.get(id)!);
    else if (kind === "stop") scene.showStop(stopById.get(id)!);
    else scene.setCamera("watch");
  }, [scene, place, canPlace, routeById, stopById]);

  const locate = useCallback(
    () =>
      new Promise<string | null>((done) => {
        if (!navigator.geolocation) return done("This browser can't share your location.");
        navigator.geolocation.getCurrentPosition(
          (p) => {
            const at = { lon: p.coords.longitude, lat: p.coords.latitude };
            if (metres(at.lon, at.lat, ...city.centre) > city.reach) return done(`You're outside the ${city.agency} area. Search for a stop instead.`);
            setMe(at);
            done(null);
          },
          () => done("Location is off. Search for a stop instead."),
          { timeout: 8000, maximumAge: 60_000 },
        );
      }),
    [city],
  );

  const error = network.error ?? stopFile.error;
  const shared = { city, now, me, routeById, stopById, failing: feeds.failing };

  return (
    <div className="live">
      <div className="map" ref={box} aria-label={`${city.live ? "Live" : "Scheduled"} 3D map of ${city.name} transit`} />
      <main className="panel">
        {error ? (
          <p className="note" role="alert">{error}</p>
        ) : view.kind === "city" ? (
          <CityPanel {...shared} routes={routes} stops={stops} vehicles={vehicles} trains={[...lives.values()].flat().filter((v) => v.started).length} hidden={hidden} setHidden={setHidden} locate={locate} ready={ready} onHelp={() => setIntro(true)} />
        ) : view.kind === "route" ? (
          <RoutePanel {...shared} route={route} dir={view.dir} lives={sameWay} all={routeLives} gaps={gaps} ready={ready} asOf={feedTime} />
        ) : view.kind === "stop" ? (
          <StopPanel {...shared} stop={stopById.get(view.stop) ?? null} lives={lives} ready={ready} locate={locate} asOf={vehicles?.t} />
        ) : (
          <TripPanel {...shared} route={route} trip={trip} lives={sameWay} stopId={target} ready={ready} camera={camera} setCamera={(c) => scene?.setCamera(c)} locate={locate} chosen={view.stop !== null} />
        )}
      </main>
      {intro && <WelcomeModal slides={LIVE_SLIDES} onDismiss={closeIntro} />}
    </div>
  );
}
