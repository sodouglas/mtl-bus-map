import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { AlertRow, LiftRow, Mode, NetworkRoute, Snapshot, VehicleRow } from "../../shared/liveTypes";
import { WelcomeModal } from "../components/WelcomeModal";
import { liftAlerts } from "./access";
import { agencyOf, CITIES, feedOf, hasTimetable, isLive, type City } from "./cities";
import { arrivals, loadNetwork, loadStops, tripHeads, tripPaths, useFeeds, useLives, useLoaded, useNow } from "./data";
import { LIVE_SLIDES, liveIntroSeen, rememberLiveIntro } from "./introSlides";
import { findGaps, metres, type Live } from "./motion";
import { CityPanel, RoutePanel, StopPanel, TripPanel, type Locate, type Me } from "./panels";
import { AppearanceButton } from "./Appearance";
import { CityPicker } from "./CityPicker";
import { Dock } from "./Dock";
import { Falling } from "./Falling";
import { formatDistance } from "./facts";
import type { Camera, Focus, Scene } from "./scene";
import { toPlaces, type Place } from "./stations";
import { PHONE, swipeable } from "./swipe";
import { useLooks, type Looks } from "./theme";
import { CANT_LOCATE, keepLocating, problemOf } from "./whereabouts";
import { cameFrom, close, moved, recall, remember, type Look } from "./trail";
import { go, parseCity, parseView, type View } from "./view";
import { setZone } from "./zone";

/** The map's code is most of the page, so it loads beside the panels and the data instead of before them. */
const mapCode = import("./scene");

const NO_ROUTES: NetworkRoute[] = [];
const NO_LIVES: Live[] = [];
const NO_ALERTS: AlertRow[] = [];
const CHOICES = Object.values(CITIES).map((c) => ({ id: c.id, name: c.name, agencies: c.agencies.map((a) => a.name).join(", ") }));

interface Opened {
  city: City;
  view: View;
  /** The view that Back returns to. */
  from: string | null;
}

/** What the link opens, with every clock set to its city's time. */
function openLink(): Opened {
  const city = parseCity(location.hash);
  setZone(city.zone);
  return { city, view: parseView(location.hash), from: cameFrom() };
}

export function LiveApp() {
  const [{ city, view, from }, setOpened] = useState(openLink);
  /** How the open view looks now. The city's own map fills it in. */
  const lookRef = useRef<() => Look | null>(() => null);
  // Listen here, not in CityApp: a new city replaces that, which could drop the step before it was noted.
  useEffect(() => {
    const change = () => {
      moved(lookRef.current());
      setOpened(openLink());
    };
    const leave = () => remember(lookRef.current());
    addEventListener("hashchange", change);
    addEventListener("pagehide", leave);
    return () => {
      removeEventListener("hashchange", change);
      removeEventListener("pagehide", leave);
    };
  }, []);
  const looks = useLooks(city);
  // A new city is a new map, so nothing from the old one can linger.
  return <CityApp key={city.id} city={city} view={view} from={from} lookRef={lookRef} looks={looks} />;
}

function CityApp({ city, view, from, lookRef, looks }: Opened & { lookRef: RefObject<() => Look | null>; looks: Looks }) {
  const { theme, sky } = looks;

  const network = useLoaded(loadNetwork, city);
  const stopFile = useLoaded(loadStops, city);
  const routes = network.value?.routes ?? NO_ROUTES;
  const routeById = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);
  // Both files, or nothing: which stops are stations depends on the routes.
  const { list: places, byStop } = useMemo(() => toPlaces((routeById.size && stopFile.value) || [], (id) => routeById.get(id)?.mode === "subway"), [stopFile.value, routeById]);

  const [me, setMe] = useState<Me | null>(null);
  const [query, setQuery] = useState("");
  /** The one kind of vehicle on the map, or null for all of them. */
  const [only, setOnly] = useState<Mode | null>(null);
  /** The kinds the map is close enough to show when none is picked. */
  const [near, setNear] = useState<Mode[]>(["subway"]);
  /** The middle of the map while it shows a few streets, or null while it shows the city. */
  const [here, setHere] = useState<[number, number] | null>(null);
  /** The stops "Around here" lists first. */
  const [catches, setCatches] = useState<string[] | null>(null);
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
    view.kind === "city" ? (city.trains ?? routes.filter((r) => r.mode === "subway").map((r) => r.id).join(" "))
    : view.kind === "stop" ? (byStop.get(view.stop)?.routes ?? []).join(" ")
    : view.route;
  const shownIds = ids.split(" ").filter(Boolean);
  const [main, ...others] = city.agencies;
  const nearby = [main, ...others.filter((a) => shownIds.some((id) => agencyOf(city, id) === a))];
  const paths = [...new Set([...nearby.flatMap((a) => a.feeds.map((f) => `/${a.id}${f}`)), ...shownIds.filter((id) => isLive(city, id)).map((id) => feedOf(city, id))])].join(" ");
  const feeds = useFeeds(paths);
  // An agency that can't be reached, and whose last answer is too old to show.
  const down = [...feeds.missing, ...feeds.failing.filter((id) => !(now - Math.max(feeds.data[`/${id}/subway`]?.t ?? 0, feeds.data[`/${id}/vehicles`]?.t ?? 0) < (city.agencies.find((a) => a.id === id)?.slowest ?? 300)))];
  const { lives: running, ready: found, heads } = useLives(city, ids, feeds, now);
  const ready = found && routes.length > 0;
  const alerts = useMemo(() => {
    const all = city.agencies.flatMap((a) => (feeds.data[`/${a.id}/alerts`] as Snapshot<AlertRow> | undefined)?.rows ?? []);
    all.push(...city.agencies.flatMap((a) => liftAlerts((feeds.data[`/${a.id}/lifts`] as Snapshot<LiftRow> | undefined)?.rows ?? [], places)));
    return all.length ? all : NO_ALERTS;
  }, [city, feeds, places]);
  // A timetable can't know that a line has stopped. Showing its trains moving would be false.
  const lives = useMemo(() => {
    const stopped = alerts.flatMap((a) => (a[0] === "closed" ? a[2].filter((id) => hasTimetable(city, id)) : []));
    return stopped.length ? new Map([...running].map(([id, list]) => [id, stopped.includes(id) ? list.filter((v) => !v.scheduled) : list])) : running;
  }, [running, alerts, city]);

  const box = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLElement>(null);
  const panel = useRef<HTMLElement>(null);
  const dock = useRef<HTMLElement>(null);
  const needle = useRef<SVGSVGElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  /** The map's code didn't arrive, as when the connection drops while the page opens. */
  const [broken, setBroken] = useState(false);
  // Only the map's first colours: changing theme later must not build a new map.
  const [first] = useState({ theme, sky });
  useEffect(() => {
    let s: Scene | null = null;
    let left = false;
    const open = ({ Scene }: Awaited<typeof mapCode>) => {
      if (left) return;
      s = new Scene(box.current!, city, first.theme, first.sky);
      s.onCamera = setCamera;
      s.onNear = setNear;
      s.onHere = setHere;
      s.onTurn = (deg) => needle.current?.style.setProperty("rotate", `${-deg}deg`);
      s.covers = () => panel.current && dock.current && top.current && { panel: panel.current.getBoundingClientRect(), bar: dock.current.getBoundingClientRect(), top: top.current.getBoundingClientRect() };
      s.arrivals = (place) => arrivals(city, place, Date.now() / 1000);
      s.paths = (route, trips) => tripPaths(city, route, trips);
      s.heads = (route) => tripHeads(city, route);
      s.onPick = (p) => go("stop" in p ? { kind: "stop", stop: p.stop } : { kind: "trip", route: p.route, trip: p.trip, stop: null });
      // Handing React an object that wraps a WebGL map: it can only exist after mount.
      setScene(s);
    };
    mapCode.then(open, () => setBroken(true));
    return () => {
      left = true;
      s?.destroy();
    };
  }, [city, first]);
  useEffect(() => scene?.setTheme(theme, sky), [scene, theme, sky]);

  // Leaving a view, or the page, notes how it looked so that Back can return to it.
  useEffect(() => {
    lookRef.current = () => {
      const map = scene?.look();
      return map ? { ...map, scroll: panel.current?.scrollTop ?? 0 } : null;
    };
    return () => {
      lookRef.current = () => null;
    };
  }, [scene, lookRef]);

  useEffect(() => scene?.setNetwork(routes), [scene, routes]);
  useEffect(() => scene?.setPlaces(places, byStop), [scene, places, byStop]);
  // A stop the rider opens must show what serves it, even if they had picked another kind.
  const opened = view.kind === "stop" ? byStop.get(view.stop) : undefined;
  const mode = opened && !opened.routes.some((id) => routeById.get(id)?.mode === only) ? null : only;
  useEffect(() => scene?.setShown(mode, opened ? [...opened.routes, ...opened.outside] : null), [scene, mode, opened]);

  useEffect(() => scene?.setCatches(catches && catches.flatMap((id) => byStop.get(id) ?? [])), [scene, catches, byStop]);

  // The main agency's buses and streetcars. The others' trains are placed by `lives`.
  const vehicles = feeds.data[`/${main.id}/vehicles`] as Snapshot<VehicleRow> | undefined;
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
  const live = routeId !== null && isLive(city, routeId, down);
  const feedTime = routeId === null ? undefined : live ? (hasTimetable(city, routeId) ? feeds.data[`/${agencyOf(city, routeId).id}/vehicles`] : feeds.data[feedOf(city, routeId)])?.t : Math.floor(now / 30) * 30;
  const owner = routeId === null ? main : agencyOf(city, routeId);
  const missing = feeds.missing.includes(main.id);
  const gaps = useMemo(() => (dir === null || !feedTime ? [] : findGaps(sameWay, feedTime)), [sameWay, dir, feedTime]);

  // The rider's stop: the one in the URL, or the vehicle's next one.
  const target = trip ? (stopId ?? trip.pattern.stops[trip.pattern.seqs.indexOf((trip.calls.find((c) => c[1] > now) ?? trip.calls[trip.calls.length - 1])[0])]) : null;

  useEffect(() => {
    if (!scene) return;
    if (!route || (view.kind === "trip" && !trip)) {
      const s = stopId ? byStop.get(stopId) : undefined;
      return scene.setFocus(null, s ? [s] : []);
    }
    const i = trip && target ? trip.pattern.stops.indexOf(target) : -1;
    // While following, the next station keeps its own label. The pin is for a stop the rider chose.
    const focus: Focus = { route, lives: sameWay, gaps, trip, stopAt: trip && i >= 0 ? trip.pattern.dist[i] : null, stop: (stopId && byStop.get(stopId)) || null };
    const shownStops = trip ? trip.pattern.stops : [...new Set(sameWay.flatMap((v) => v.pattern.stops))];
    scene.setFocus(focus, [...new Set(shownStops.map((id) => byStop.get(id)).filter((s) => s !== undefined))]);
  }, [scene, view.kind, route, sameWay, gaps, trip, target, stopId, byStop]);

  // Move the camera only when the view changes, not on every data refresh.
  const place = view.kind === "city" ? "city" : view.kind === "route" ? `route ${view.route}` : view.kind === "stop" ? `stop ${view.stop}` : `trip ${view.trip} ${view.stop ?? ""}`;
  const canPlace = view.kind === "city" || (view.kind === "route" ? !!route : view.kind === "stop" ? byStop.has(view.stop) : !!trip);
  const placed = useRef(false);
  /** Closing by pressing the city's name: show all of it, not the part they left. */
  const whole = useRef(false);
  const scroll = useRef(0);
  useEffect(() => {
    if (!scene || !canPlace) return;
    const first = !placed.current;
    placed.current = true;
    const look = recall();
    const all = whole.current;
    whole.current = false;
    if (look && !all) {
      scroll.current = look.scroll;
      return scene.restore(look, first);
    }
    const [kind, id, chosen] = place.split(" ");
    // Only the first view frames the whole city. After that, stay where the rider is.
    if (kind === "city") {
      if (first || all) scene.showCity(first);
      else scene.riseHere();
    }
    else if (kind === "route") scene.showRoute(routeById.get(id)!);
    else if (kind === "stop") scene.showStop(byStop.get(id)!);
    else scene.setCamera(chosen ? "watch" : "ride");
  }, [scene, place, canPlace, routeById, byStop]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat || e.isComposing) return;
      if (e.target instanceof HTMLInputElement) {
        if (query) setQuery("");
        else e.target.blur();
      } else if (view.kind !== "city") close();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [view.kind, query]);

  const seeAll = () => {
    if (view.kind === "city") scene?.showCity();
    else whole.current = close() || whole.current;
  };

  /** What to say when a location is in none of this city's streets, or null when it is. */
  const elsewhere = useCallback(
    (at: Me) => {
      const covers = (c: City) => metres(at.lon, at.lat, ...c.centre) <= c.reach;
      if (covers(city)) return null;
      const other = Object.values(CITIES).find(covers);
      return other ? `You're near ${other.name}. Switch city to see what's around you.` : `You're outside the ${main.name} area. Search for a stop instead.`;
    },
    [city, main],
  );

  /** Ends the watch on the rider's location. Null while there is none. */
  const watch = useRef<(() => void) | null>(null);
  useEffect(() => () => watch.current?.(), []);
  const [watching, setWatching] = useState(false);
  const following = !watching ? "off" : camera === "me" ? "on" : "away";
  /** The location button: follow the rider, return to them after they looked elsewhere, or stop. */
  const follow = () =>
    new Promise<string | null>((done) => {
      if (!navigator.geolocation) return done(CANT_LOCATE);
      if (!scene) return done("The map is still loading. Try again in a moment.");
      if (following === "away") {
        scene.followMe();
        return done(null);
      }
      const end = () => {
        watch.current?.();
        watch.current = null;
        setWatching(false);
        setMe(null);
        scene.setMe(null);
      };
      if (following === "on") {
        end();
        return done("Stopped following your location.");
      }
      let noted: { at: Me; t: number } | null = null;
      watch.current = keepLocating((coords) => {
        const at = { lon: coords.longitude, lat: coords.latitude };
        const first = !noted;
        const wrong = first && elsewhere(at);
        if (wrong) {
          end();
          return done(wrong);
        }
        scene.setMe(at);
        // The map takes every step. The lists of stops needn't: in a car they would never hold still, and each new stop asks for its times.
        const t = performance.now();
        if (!noted || (t - noted.t > 10_000 && metres(at.lon, at.lat, noted.at.lon, noted.at.lat) > 25)) {
          noted = { at, t };
          setMe(at);
        }
        if (!first) return;
        setWatching(true);
        scene.followMe();
        done(coords.accuracy > 500 ? `Your location is only accurate to about ${formatDistance(coords.accuracy)}.` : "Following you. Drag the map to look around.");
      }, (message) => {
        end();
        done(message);
      });
    });

  const locate = useCallback<Locate>(
    (then) =>
      new Promise<string | null>((done) => {
        if (!navigator.geolocation) return done(CANT_LOCATE);
        navigator.geolocation.getCurrentPosition(
          ({ coords }) => {
            const at = { lon: coords.longitude, lat: coords.latitude };
            const wrong = elsewhere(at);
            if (wrong) return done(wrong);
            setMe(at);
            scene?.setMe(at);
            if (then === "nearest") {
              const far = (p: Place) => metres(at.lon, at.lat, p.lon, p.lat);
              const best = places.filter((p) => p.station).reduce<Place | null>((a, p) => (a && far(a) <= far(p) ? a : p), null);
              if (best) go({ kind: "stop", stop: best.id });
            }
            done(coords.accuracy > 500 ? `Your location is only accurate to about ${formatDistance(coords.accuracy)}.` : null);
          },
          (e) => done(problemOf(e)),
          { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 },
        );
      }),
    [elsewhere, scene, places],
  );

  // A new view starts at its top, not wherever the last one was scrolled to.
  const page = view.kind === "trip" ? view.trip : view.kind;
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a clean-up.
    panel.current?.scrollTo(0, 0);
  }, [page]);
  // Unless it was left part way down. The list has to have loaded to scroll that far.
  useEffect(() => {
    if (!ready || !canPlace) return;
    if (scroll.current) panel.current?.scrollTo(0, scroll.current);
    scroll.current = 0;
  }, [page, ready, canPlace]);

  // Folded to a card or not, by page. A phone starts with the city folded, so the map comes first.
  const [folds, setFolds] = useState<Record<string, boolean>>(() => ({ city: matchMedia(PHONE).matches }));
  const small = folds[page] ?? false;
  const swipe = useRef<ReturnType<typeof swipeable> | null>(null);
  useEffect(() => {
    if (!panel.current) return;
    const s = swipeable(panel.current, (small) => setFolds((f) => ({ ...f, [page]: small })));
    swipe.current = s;
    return () => s.stop();
  }, [page]);

  const error = network.error ?? stopFile.error ?? (broken ? "The map couldn't load. Check your connection, then reload the page." : null);
  const shared = { city, from, now, me, routeById, byStop, alerts, down, missing };
  const color = route?.color ?? "var(--ink)";

  return (
    <div className="live" style={{ "--line-number": city.numbers.line, "--route-number": city.numbers.route } as CSSProperties}>
      <div className="map" ref={box} aria-label={`3D map of ${city.name} transit`} />
      {sky && (sky.rain > 0 || sky.snow > 0) && <Falling rain={sky.rain} snow={sky.snow} dark={theme === "dark"} />}
      <header className="top" ref={top}>
        <a className="brand" href={import.meta.env.BASE_URL} title="Routely home"><img src={`${import.meta.env.BASE_URL}logo_med.svg`} alt="" width="22" height="22" />Routely</a>
        <CityPicker cities={CHOICES} city={city.id} onPick={(id) => go({ kind: "city" }, CITIES[id])} onWhole={seeAll} />
        <AppearanceButton city={city} now={now} looks={looks} />
      </header>
      <main className={`panel${small ? " panel--small" : ""}`} ref={panel}>
        <div className="grip" aria-hidden />
        {view.kind !== "city" && (
          <button type="button" className="fold close" aria-label={`Close and return to ${city.name}`} title="Close (Esc)" onClick={close}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}
        <button type="button" className="fold" aria-expanded={!small} aria-label={small ? "Show all details" : "Show less"} title={small ? "Show all details" : "Show less"} onClick={() => swipe.current?.toggle()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 15 6-6 6 6" /></svg>
        </button>
        <div className="page" key={page} style={{ "--c": color } as React.CSSProperties}>
        {error ? (
          <p className="note" role="alert">{error}</p>
        ) : view.kind === "city" ? (
          <CityPanel {...shared} routes={routes} places={places} vehicles={vehicles} lives={lives} near={near} here={here} feeds={feeds} onCatches={setCatches} only={only} setOnly={setOnly} query={query} setQuery={setQuery} open={() => setFolds((f) => ({ ...f, city: false }))} ready={ready} />
        ) : view.kind === "route" ? (
          <RoutePanel {...shared} route={route} dir={view.dir} lives={sameWay} all={routeLives} heads={(routeId && heads.get(routeId)) || undefined} gaps={gaps} ready={ready} />
        ) : view.kind === "stop" ? (
          <StopPanel {...shared} feeds={feeds} place={byStop.get(view.stop) ?? null} lives={lives} ready={ready} locate={locate} />
        ) : (
          <TripPanel {...shared} route={route} trip={trip} row={(feeds.data[`/${owner.id}/vehicles`] as typeof vehicles)?.rows.find((r) => r[2] === view.trip) ?? null} lives={sameWay} stopId={target} ready={ready} camera={camera} setCamera={(c) => (c === "free" ? scene?.letGo() : scene?.setCamera(c))} showLine={() => trip && scene?.showLine(trip)} locate={locate} chosen={view.stop !== null} />
        )}
        </div>
      </main>
      <Dock ref={dock} agency={owner.name} slowest={owner.slowest} source={routeId ? (!live ? "planned" : missing ? "none" : "live") : city.live ? "live" : missing ? "planned" : feeds.data["/exo/vehicles"] && !down.includes("exo") ? "mixed+" : "mixed"} now={now} asOf={feedTime ?? vehicles?.t} failing={feeds.failing.includes(owner.id)} locate={locate} follow={follow} following={following} needle={needle} faceNorth={() => scene?.faceNorth()} onHelp={() => setIntro(true)} />
      {intro && <WelcomeModal slides={LIVE_SLIDES} onDismiss={closeIntro} note="Map data © OpenStreetMap contributors" />}
    </div>
  );
}
