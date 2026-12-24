import { Fragment, useEffect, useMemo, useState } from "react";
import type { AlertRow, Mode, NetworkRoute, Snapshot, VehicleRow } from "../../shared/liveTypes";
import { accessOf, reachable } from "./access";
import { arrivalsAround, arrivalsAt, shownMinutes } from "./arrivals";
import { ink } from "./badges";
import { agencyOf, feedOf, hasTimetable, isLive, isNight, type AgencyId, type City } from "./cities";
import { useFeeds, useLives, type Feeds } from "./data";
import { detailsOf, trainSize, type Neighbour } from "./details";
import { between, basisOf, distanceAt, metres, statusOf, timeAt, type Basis, type Gap, type Live } from "./motion";
import { formatDistance, hasSchedule, MODE_COLOR } from "./facts";
import type { Camera } from "./scene";
import { asSigned, cornerOf, headed, lettered, signOf, withoutWay, type Place } from "./stations";
import { goBack, swap } from "./trail";
import { go, hashOf, parseCity, parseView, type View } from "./view";
import { zoned } from "./zone";

export interface Me {
  lon: number;
  lat: number;
}

/** Resolves to a message for the rider, or null when all is well. */
export type Locate = (then?: "show" | "nearest") => Promise<string | null>;

interface Shared {
  city: City;
  now: number;
  me: Me | null;
  routeById: Map<string, NetworkRoute>;
  byStop: Map<string, Place>;
  alerts: AlertRow[];
  /** Agencies whose live feed isn't answering, or isn't set up. */
  down: AgencyId[];
  /** The main agency's live feed isn't set up, so there are no buses. */
  missing: boolean;
  /** The view that Back returns to. Null when the page was opened on this one. */
  from: string | null;
}

const minutes = (s: number) => Math.max(0, Math.floor(s / 60));
const due = (s: number) => (shownMinutes(s) ? `${shownMinutes(s)} min` : "now");
/** Streets aren't straight lines: 1.3 is a common detour factor, 1.25 m/s an easy pace. */
const walkSeconds = (m: number) => (m * 1.3) / 1.25;
/** Metres. Past this the rider is looking around, not about to walk there, so nothing is timed for them. */
const WALKABLE = 2500;
const walkTo = (me: Me | null, p: Place) => {
  const m = me ? metres(me.lon, me.lat, p.lon, p.lat) : Infinity;
  return m < WALKABLE ? walkSeconds(m) : null;
};

const clockTime = zoned("en-CA", { hour: "numeric", minute: "2-digit" });
const clockHour = zoned("en-CA", { hour: "numeric", hourCycle: "h23" });
const clock = (t: number) => clockTime.format(t * 1000);

function lateText(late: number): string {
  const m = Math.round(Math.abs(late) / 60);
  const s = statusOf(late);
  return s === "ontime" || m === 0 ? "On time" : `${m} min ${s}`;
}

const paint = (r: NetworkRoute) => ({ "--c": r.color, "--on": ink(r.color) }) as React.CSSProperties;

/** The route's number as its signs show it. `number` adds the branch, as in 94A. */
function Badge({ route, number }: { route: NetworkRoute; number?: string | null }) {
  return (
    <span className={`badge badge--${route.night ? "night" : route.mode}`} style={paint(route)}>
      {number ?? route.short}
    </span>
  );
}

/** A direction as the city's agency says it: "Northbound" in Toronto, "North" in Montréal. Trains have none. */
function wayOf(city: City, head: string): string | null {
  const { way } = signOf(head);
  return way && way + (city.bound ?? "");
}

/** STM's stop signs are only in French. */
const FRENCH: Record<string, string> = { North: "Nord", South: "Sud", East: "Est", West: "Ouest" };

/** Number above direction, like the marker on a stop: in a strip in Toronto, in the number's own plate in Montréal. Trains go by their last station instead. */
function Sign({ city, route, head }: { city: City; route: NetworkRoute; head: string }) {
  const { number, way: compass } = signOf(head);
  const way = wayOf(city, head);
  if (compass && !city.bound) return <span className="badge plate" style={paint(route)}>{number ?? route.short}<small lang="fr">{FRENCH[compass]}</small></span>;
  const badge = <Badge route={route} number={number} />;
  return way ? <span className={`sign${route.night ? " sign--night" : ""}`} style={paint(route)}>{badge}<span><i aria-hidden>{way[0]}</i>{way}</span></span> : badge;
}

/** The lines at a station, or the route numbers at a stop. */
function Lines({ ids, routeById, except }: { ids: string[]; routeById: Map<string, NetworkRoute>; except?: string }) {
  // On one REM branch, the others aren't a place to change.
  const same = (id: string) => id === except || (id.startsWith("R") && !!except?.startsWith("R"));
  const routes = asSigned(ids.filter((id) => !same(id)).flatMap((id) => routeById.get(id) ?? []));
  return routes.length ? <span className="lines">{routes.slice(0, 5).map((r) => <Badge key={r.id} route={r} />)}</span> : null;
}

const KIND: Record<Mode, string> = { subway: "train", streetcar: "streetcar", bus: "bus" };
const kindOf = (r: NetworkRoute) => (r.boat ? "ferry" : KIND[r.mode]);

/** Returns to the view the rider came from, named so they know which. `parent` is for shared links. */
function Back({ parent, city, from, routeById, byStop }: Shared & { parent: View }) {
  const to = from === null ? parent : parseView(from);
  // A link can lead here from another city, whose lines and stops this one doesn't know.
  const home = from === null ? city : parseCity(from);
  const route = to.kind === "route" || to.kind === "trip" ? routeById.get(to.route) : undefined;
  const name =
    to.kind === "city" || home !== city ? home.name
    : to.kind === "stop" ? byStop.get(to.stop)?.name
    : route && (to.kind === "route" ? `${route.short} ${route.name}` : `${route.short} ${kindOf(route)}`);
  return (
    <button type="button" className="back" onClick={() => goBack(parent)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m15 5-7 7 7 7" /></svg>
      <span>{name ?? "Back"}</span>
    </button>
  );
}

/** The International Symbol of Access. Only for what an agency lists as accessible. */
const Wheelchair = ({ label }: { label?: string }) => (
  <svg className="wheelchair" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
    <circle cx="10" cy="3.6" r="1.6" fill="currentColor" stroke="none" />
    <path d="M10 7.5v7h6l3 5.5M10 10.5h5M7.2 11.8a5.4 5.4 0 1 0 7.4 6.6" />
  </svg>
);

/** Whether someone who can't use stairs can board here. What isn't known is said, never left out: silence would read as a yes. */
function AccessNote({ city, place, alerts, feeds, now, routeById }: Shared & { place: Place; feeds: Feeds }) {
  const a = accessOf(city, place, alerts, feeds.data, now);
  const names = (ids: string[]) => [...new Set(ids.map((id) => agencyOf(city, id).name))].join(" and ");
  const said = [...a.yes, ...a.no];
  if (!said.length) return <p className="access"><span>{names(a.unknown)} {names(a.unknown).includes(" and ") ? "don't" : "doesn't"} say whether this {place.station ? "station" : "stop"} is accessible.</span></p>;
  if (!a.yes.length) return <p className="access"><span><b>{place.station ? "Not step-free" : "Not an accessible stop"}</b><small>{names(a.no)} {names(a.no).includes(" and ") ? "list" : "lists"} it as not accessible</small></span></p>;
  if (!place.station) return <p className="access"><Wheelchair /><span><b>Accessible stop</b>{agencyOf(city, a.yes[0]).id === "stm" && <small>Some buses can't take a wheelchair. STM's site says which.</small>}</span></p>;
  return (
    <div className="access">
      <Wheelchair />
      <div>
        {a.broken.length > 0 && <><b className="lift-out">{a.broken.length > 1 ? "Elevators" : "Elevator"} out of service</b><ul>{a.broken.map((text) => <li key={text}>{text}</li>)}</ul></>}
        <b>Step-free{a.broken.length > 0 && " when its elevators work"}{a.no.length || a.unknown.length ? <> for<Lines ids={a.yes} routeById={routeById} /></> : a.broken.length ? "" : " station"}</b>
        {a.no.length > 0 && <small>Not for<Lines ids={a.no} routeById={routeById} /></small>}
        {a.unknown.length > 0 && <small>{names(a.unknown)} doesn't say for its own trains</small>}
        {a.broken.length > 0 ? null
          : a.checked ? <small>No elevator reported out of service at {clock(a.checked)}</small>
          : a.silent.length < new Set(a.yes.map((id) => agencyOf(city, id).name)).size && <small>Elevator outages can't be checked right now</small>}
        {a.silent.length > 0 && <small>{a.silent.join(" and ")} elevator outages aren't published, so check with {a.silent.length > 1 ? "them" : "it"}</small>}
      </div>
    </div>
  );
}

const URGENT = (a: AlertRow) => a[0] === "closed" || a[0] === "delay" || a[0] === "detour";

/** Service alerts, worst first. Closed to one line until asked for, unless there is only one. */
function Alerts({ list, routeById, now, showLines = false }: { list: AlertRow[]; routeById: Map<string, NetworkRoute>; now: number; showLines?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  const order: AlertRow[0][] = ["closed", "delay", "detour", "lift", "access", "change"];
  const sorted = [...list].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const routes = [...new Set(sorted.flatMap((a) => a[2]))].flatMap((id) => routeById.get(id) ?? []);
  const single = sorted.length === 1;
  return (
    <section className={`alerts${sorted.some((a) => a[0] === "closed") ? " alerts--closed" : ""}`}>
      {!single && (
        <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="row-main"><i aria-hidden />{sorted.length} service alerts</span>
          {showLines && !open && <span className="lines">{routes.slice(0, 4).map((r) => <Badge key={r.id} route={r} />)}</span>}
          <Chevron open={open} />
        </button>
      )}
      {(single || open) && (
        <ul>
          {sorted.map(([kind, text, , , start]) => (
            <li key={text + start} className={`alert alert--${kind}`}>
              {single && <i aria-hidden />}
              <span>{text}{URGENT([kind, "", [], [], 0, 0]) && now - start < 86400 && <small>Since {clock(start)}</small>}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const Chevron = ({ open }: { open: boolean }) => (
  <svg className={`chevron${open ? " chevron--open" : ""}`} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
);

/** Why some trains follow a timetable, by agency. */
function planned(city: City, routes: NetworkRoute[], down: AgencyId[]): string {
  const [main, ...others] = city.agencies;
  const shown = [main, ...others.filter((a) => routes.some((r) => agencyOf(city, r.id) === a))];
  const never = shown.filter((a) => a.source === "timetable");
  const now = shown.filter((a) => a.source === "either" && down.includes(a.id));
  const names = (list: string[]) => list.join(" and ");
  return [
    `${names(never.map((a) => a.trains))}${routes.some((r) => r.boat) ? "" : " trains"} follow the timetable, because ${names(never.map((a) => a.name))} ${never.length > 1 ? "don't" : "doesn't"} publish where they are.`,
    ...now.map((a) => `${a.name} trains do too for now, because its live data isn't available.`),
  ].join(" ");
}

const MODES: [Mode, string][] = [["subway", "Trains"], ["streetcar", "Streetcars"], ["bus", "Buses"]];

/** Following more routes than this at once is a lot for a phone. The nearest come first. */
const MOST_ROUTES = 12;
/** How long to wait, in seconds, for every route to answer before listing those that have. */
const LONG_ENOUGH = 3;

/** How many rows have their stop named on the map. More would cover it in names. */
const MARKED = 4;

/** What "Around here" lists, for the map to mark. */
export interface Catches {
  trips: string[];
  stops: string[];
}

/** What can be caught around the middle of the map. `stops` are nearest first. */
function Around(p: Shared & { stops: Place[]; /** The list is about the rider's own spot, not a place they are looking at from afar. */ mine: boolean; lives: Map<string, Live[]>; feeds: Feeds; only: Mode | null; ready: boolean; onCatches: (c: Catches | null) => void }) {
  const { city, now, me } = p;
  const wanted = (id: string) => {
    const r = p.routeById.get(id);
    return r && (!p.only || r.mode === p.only);
  };
  // The city view already follows the trains. Asked for even while folded, because the map marks what is listed.
  const street = [...new Set(p.stops.flatMap((s) => s.routes))].filter((id) => wanted(id) && p.routeById.get(id)!.mode !== "subway").slice(0, MOST_ROUTES);
  const ids = p.missing ? "" : street.join(" ");
  const own = useFeeds(ids && ids.split(" ").map((id) => feedOf(city, id)).join(" "));
  const feeds = useMemo(() => ({ ...p.feeds, data: { ...p.feeds.data, ...own.data } }), [p.feeds, own.data]);
  const { lives, ready } = useLives(city, ids, feeds, now);
  const [asked, setAsked] = useState({ ids, at: now });
  if (asked.ids !== ids) setAsked({ ids, at: now });

  const all = new Map([...p.lives, ...lives].filter(([id]) => wanted(id)));
  // Exploring somewhere else, how far it is from the rider doesn't matter: nothing is out of reach.
  const awayFrom = (s: Place) => (me && p.mine ? metres(me.lon, me.lat, s.lon, s.lat) : null);
  const rows = arrivalsAround(p.stops, all, now, (s) => walkSeconds(awayFrom(s) ?? 0)).slice(0, 14);
  // The map marks the same vehicles and stops. Told only when they change, not every second.
  const { onCatches } = p;
  const trips = rows.flatMap((r) => (r.missed ? [] : r.next.slice(0, 2).map((n) => n.v.trip))).sort().join(" ");
  const stops = [...new Set(rows.filter((r) => !r.missed).slice(0, MARKED).map((r) => r.place.id))].sort().join(" ");
  useEffect(() => onCatches(trips ? { trips: trips.split(" "), stops: stops.split(" ") } : null), [onCatches, trips, stops]);
  useEffect(() => () => onCatches(null), [onCatches]);
  const done = (ready && p.ready) || now - asked.at > LONG_ENOUGH;

  return (
    <section className="around">
      <h2>{p.mine ? "Near you" : "Around here"}<span>Arrives</span></h2>
      {!p.stops.length ? <p className="note">No {p.only ? `${KIND[p.only]} stops` : "stops"} here. Move the map to find some.</p>
        : !done ? <p className="note">Checking what's coming…</p>
        : !rows.length ? <p className="note">Nothing is predicted around here right now.</p> : (
        <ul className="list arrivals">
          {rows.map(({ route: id, heads, next, place, missed }) => {
            const away = awayFrom(place);
            const route = p.routeById.get(id)!;
            // With its letter, like the map (100B), unless the times shown are for different branches.
            const numbers = new Set(next.slice(0, 3).map((n) => lettered(city, route, n.v.pattern.head)));
            return (
              <li key={`${id} ${next[0].v.pattern.dir}`}>
                <button type="button" className="row" onClick={() => go({ kind: "trip", route: id, trip: next[0].v.trip, stop: next[0].stop })}>
                  <Badge route={route} number={numbers.size === 1 ? [...numbers][0] : null} />
                  <span className="row-main"><span className="to">to {heads.join(" or ")}</span><small className="from"><span>{next[0].v.scheduled && "Scheduled, "}{cornerOf(place)}</span>{away !== null && <span>{formatDistance(away)}</span>}</small></span>
                  <span className={`eta${missed ? " eta--missed" : ""}`}>{due(next[0].time - now)}{next.length > 1 && <small>then {next.slice(1, 3).map((n) => minutes(n.time - now)).join(", ")}</small>}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function CityPanel(p: Shared & {
  routes: NetworkRoute[];
  places: Place[];
  vehicles: Snapshot<VehicleRow> | undefined;
  lives: Map<string, Live[]>;
  near: Mode[];
  /** The middle of the map while it shows a few streets, or null while it shows the city. */
  here: [number, number] | null;
  feeds: Feeds;
  onCatches: (c: Catches | null) => void;
  only: Mode | null;
  setOnly: (m: Mode | null) => void;
  query: string;
  setQuery: (q: string) => void;
  /** Unfolds the panel, so that results have somewhere to go. */
  open: () => void;
  ready: boolean;
}) {
  const { query } = p;

  const onLine = (id: string) => p.lives.get(id)?.filter((v) => v.started).length ?? 0;
  const trains = [...p.lives.keys()].reduce((n, id) => n + (p.routeById.get(id)?.boat ? 0 : onLine(id)), 0);
  const counts = useMemo(() => {
    const c: Record<Mode, number> = { subway: trains, streetcar: 0, bus: 0 };
    for (const r of p.vehicles?.rows ?? []) c[p.routeById.get(r[1])?.mode ?? "bus"]++;
    return c;
  }, [p.vehicles, trains, p.routeById]);

  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const all = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    return {
      routes: p.routes.filter((r) => all(`${r.short} ${r.name}`)).sort((a, b) => Number(b.short === query.trim()) - Number(a.short === query.trim())).slice(0, 6),
      places: p.places.filter((s) => all(s.name)).slice(0, 12),
    };
  }, [query, p.routes, p.places]);

  const hour = Number(clockHour.format(p.now * 1000));
  // What the map shows up close: the stops around its middle, of the chosen kind.
  const around = useMemo(() => {
    if (!p.here) return null;
    // The rider's own spot, while it is on screen, is a better middle than the map's.
    const mine = p.me !== null && metres(p.me.lon, p.me.lat, ...p.here) < 800;
    const [lon, lat] = p.me && mine ? [p.me.lon, p.me.lat] : p.here;
    const stops = p.places
      .filter((s) => !p.only || s.routes.some((id) => p.routeById.get(id)?.mode === p.only))
      // By day, a stop with only night buses has nothing to catch.
      .filter((s) => hour < 6 || !s.routes.every((id) => isNight(p.city, p.routeById.get(id)?.short ?? "")))
      .map((s) => ({ s, m: metres(lon, lat, s.lon, s.lat) })).filter(({ m }) => m < 800).sort((a, b) => a.m - b.m).slice(0, 24).map(({ s }) => s);
    return { stops, mine };
  }, [p.city, p.here, p.me, p.places, p.only, p.routeById, hour]);

  const placeRow = (s: Place) => (
    <li key={s.id}>
      <button type="button" className="row" onClick={() => go({ kind: "stop", stop: s.id })}>
        <span className="row-main">{s.name}<Lines ids={s.routes} routeById={p.routeById} /></span>
      </button>
    </li>
  );
  const kinds = MODES.filter(([m]) => m !== "streetcar" || p.city.live);
  const lists = (m: Mode) => !p.only || p.only === m;
  const local = around && new Set(around.stops.flatMap((s) => [...s.routes, ...s.outside]));
  const urgent = p.alerts.filter((a) => URGENT(a) && a[2].length && (!local || a[2].some((id) => local.has(id))) && (!p.only || a[2].some((id) => p.routeById.get(id)?.mode === p.only)));
  const closed = new Set(urgent.flatMap((a) => (a[0] === "closed" ? a[2] : [])));
  const day = p.routes.filter((r) => r.mode !== "bus" && !isNight(p.city, r.short));

  return (
    <>
      <h1 className={`count${!p.missing && (trains || !p.ready) ? " count--told" : ""}`}>{trains ? <><b>{trains}</b> trains {p.city.live ? "running now" : "due to be running now"}</> : p.ready ? `No trains are ${p.city.live ? "running" : "scheduled"} right now` : p.city.live ? "Finding trains…" : "Loading the timetable…"}</h1>
      <div className="find keep">
        <input type="search" value={query} onFocus={p.open} onChange={(e) => p.setQuery(e.target.value)} placeholder="Your stop or route" aria-label="Search for a stop or route" />
      </div>
      {!p.missing && !found && <div className={`modes keep${around ? " modes--local" : ""}`} role="group" aria-label="Show on the map">
        <button type="button" aria-pressed={!p.only} onClick={() => p.setOnly(null)} title="Trains from far away, then streetcars and buses as you zoom in">
          <span>Auto</span> {!around && <b>By zoom</b>}
        </button>
        {kinds.map(([m, label]) => (
          <button key={m} type="button" aria-pressed={p.only === m} onClick={() => p.setOnly(p.only === m ? null : m)}>
            <span><i className={(p.only ? p.only === m : p.near.includes(m)) ? "" : "off"} style={{ "--c": MODE_COLOR[m] } as React.CSSProperties} aria-hidden />{label}</span> {!around && <b>{(m === "subway" ? p.ready || trains : p.vehicles) ? counts[m].toLocaleString("en-CA") : "–"}</b>}
          </button>
        ))}
      </div>}
      {found ? (
        <ul className="list">
          {found.routes.map((r) => (
            <li key={r.id}>
              <button type="button" className="row" onClick={() => go({ kind: "route", route: r.id, dir: 0 })}>
                <Badge route={r} />
                <span className="row-main">{r.name}</span>
              </button>
            </li>
          ))}
          {found.places.map((s) => placeRow(s))}
          {!found.routes.length && !found.places.length && <li className="note">Nothing matches. Try a name like “{p.city.example}”.</li>}
        </ul>
      ) : (
        <>
          <Alerts list={urgent} routeById={p.routeById} now={p.now} showLines />
          {around && <Around {...p} {...around} />}
          {!around && lists("subway") && p.city.agencies.map((a) => ({ a, trains: day.filter((r) => r.mode === "subway" && agencyOf(p.city, r.id) === a) })).filter(({ trains }) => trains.length).map(({ a, trains }) => <Fragment key={a.id}>
          <h2>{p.city.agencies.length > 1 ? a.trains : "Lines"}<span>Trains</span></h2>
          <ul className="list">
            {trains.map((r) => (
              <li key={r.id}>
                <button type="button" className="row" onClick={() => go({ kind: "route", route: r.id, dir: 0 })}>
                  <Badge route={r} />
                  <span className="row-main">{r.name.replace(/^Line \d+ /, "").replace(/ Line$/, "")}{closed.has(r.id) ? <small className="closed">{isLive(p.city, r.id, p.down) ? "Part of the line is closed" : "Service is interrupted"}</small> : p.city.planned?.includes(r.id) && <small>Scheduled, not live</small>}</span>
                  <span className="row-side">{p.ready && onLine(r.id)}</span>
                </button>
              </li>
            ))}
          </ul>
          </Fragment>)}
          {!around && p.city.live && lists("streetcar") && (
            <>
              <h2>Streetcars</h2>
              <div className="chips">
                {day.filter((r) => r.mode === "streetcar").map((r) => (
                  <button key={r.id} type="button" onClick={() => go({ kind: "route", route: r.id, dir: 0 })} aria-label={`${r.short} ${r.name}`}>
                    <Badge route={r} />
                  </button>
                ))}
              </div>
            </>
          )}
          {!around && p.only === "bus" && <p className="note">Press a bus on the map, or type its number above.</p>}
          {!around && lists("subway") && !p.city.live && <p className="note">{planned(p.city, p.routes, p.down)}{p.missing && " Live buses and service alerts aren't available right now."}</p>}
        </>
      )}
      {p.city.routeMap && <a className="onward" href={`${import.meta.env.BASE_URL}map${hashOf({ kind: "city" }, p.city)}`}>
        Find a route between two places
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </a>}
      {p.city.legend && <p className="note legend">{p.city.legend}</p>}
    </>
  );
}

export function RoutePanel(p: Shared & { route: NetworkRoute | null; dir: number; lives: Live[]; all: Live[]; heads?: (string | undefined)[]; gaps: Gap[]; ready: boolean }) {
  const { route } = p;
  if (!route) return <p className="note">Loading route…</p>;

  const label = (dir: number) => {
    const head = p.all.find((v) => v.pattern.dir === dir)?.pattern.head ?? p.heads?.[dir];
    return head ? (wayOf(p.city, head) ?? `To ${headed({ pattern: { head } })}`) : `Direction ${dir + 1}`;
  };
  const timed = hasSchedule(route);
  const agency = agencyOf(p.city, route.id).name;
  const live = !hasTimetable(p.city, route.id);
  const closed = p.alerts.some((a) => a[0] === "closed" && a[2].includes(route.id));
  const running = p.lives.filter((v) => v.started);
  const waiting = p.lives.length - running.length;
  const left = (v: Live) => v.shape[v.shape.length - 1][2] - distanceAt(v.knots, p.now);
  const ordered = [...running].sort((a, b) => left(a) - left(b));
  const gapOf = new Map(p.gaps.map((g) => [g.behind, g]));
  const bunched = ordered.filter((v) => gapOf.get(v)?.kind === "bunched").length;
  const long = ordered.filter((v) => gapOf.get(v)?.kind === "long").length;

  return (
    <>
      <Back {...p} parent={{ kind: "city" }} />
      <h1><Badge route={route} /> {route.name.replace(/^Line \d+ /, "")}</h1>
      <div className="tabs" role="group" aria-label="Direction">
        {[0, 1].map((d) => (
          <button key={d} type="button" aria-pressed={p.dir === d} onClick={() => swap({ kind: "route", route: route.id, dir: d })}>{label(d)}</button>
        ))}
      </div>
      <Alerts list={p.alerts.filter((a) => a[2].includes(route.id) || (a[0] === "lift" && a[3].some((id) => p.byStop.get(id)?.routes.includes(route.id))))} routeById={p.routeById} now={p.now} />
      {!p.ready && !(live && p.missing) ? <p className="note">Finding vehicles…</p> : !p.lives.length ? <p className="note">{p.all.length ? "Nothing is running this way right now." : !live ? (closed ? "Service is interrupted, so scheduled trains aren't shown." : "No trains are scheduled right now.") : p.missing ? `Live ${agency} buses aren't available right now.` : `${agency} isn't sending current predictions for this route, so we can't show its vehicles. It may still be running.`}</p> : (
        <>
          {timed && <p className="summary">
            {long || bunched ? (
              <>{long > 0 && <span className="k k--long">{long} long {long === 1 ? "gap" : "gaps"}</span>}{bunched > 0 && <span className="k k--bunched">{bunched} bunched</span>}</>
            ) : "Evenly spaced right now."}
          </p>}
          <ol className="strip">
            {ordered.map((v) => {
              const gap = gapOf.get(v);
              const next = v.calls.find((c) => c[1] > p.now) ?? v.calls[v.calls.length - 1];
              const stop = p.byStop.get(v.pattern.stops[v.pattern.seqs.indexOf(next[0])]);
              return (
                <li key={v.trip}>
                  {gap && (
                    <p className={`gap gap--${timed ? gap.kind : "normal"}`}>
                      {timed && gap.kind === "bunched" ? "Bunched: " : ""}{gap.actual < 60 ? "under 1" : Math.round(gap.actual / 60)} min behind
                      {timed && <span> · {Math.round(gap.scheduled / 60)} scheduled</span>}
                    </p>
                  )}
                  <button type="button" className="row" onClick={() => go({ kind: "trip", route: route.id, trip: v.trip, stop: null })}>
                    <i className={`dot${timed ? ` dot--${statusOf(v.late)}` : ""}`} style={timed ? undefined : { background: route.color }} aria-hidden />
                    <span className="row-main">{stop ? withoutWay(stop.name) : "On route"}<small>to {headed(v)}</small></span>
                    <span className="row-side">{timed ? lateText(v.late) : due(next[1] - p.now)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {waiting > 0 && <p className="note">{live ? `${waiting} more waiting to leave the first stop.` : `${waiting} more leave in the next 45 min.`}</p>}
        </>
      )}
    </>
  );
}

export function StopPanel(p: Shared & { place: Place | null; feeds: Feeds; lives: Map<string, Live[]>; ready: boolean; locate: Locate }) {
  const [message, setMessage] = useState<string | null>(null);
  const { place } = p;
  if (!place) return <p className="note">Loading stop…</p>;
  const live = place.routes.some((id) => !hasTimetable(p.city, id));

  const sorted = arrivalsAt(place, p.lives, p.now).flatMap((g) => (p.routeById.has(g.route) ? [{ ...g, route: p.routeById.get(g.route)! }] : []));
  const walk = walkTo(p.me, place);

  return (
    <>
      <Back {...p} parent={{ kind: "city" }} />
      <h1>{place.name}</h1>
      <Lines ids={place.routes} routeById={p.routeById} />
      <AccessNote {...p} place={place} />
      {walk !== null ? <p className="lead">About {Math.max(1, Math.round(walk / 60))} min walk from you</p> : !p.me && (
        <p className="lead"><button type="button" className="link" onClick={() => void p.locate().then(setMessage)}>Add your walking time</button>{message && ` ${message}`}</p>
      )}
      <Alerts list={p.alerts.filter((a) => (a[0] !== "lift" && a[3].some((id) => place.platforms.includes(id))) || (a[0] === "closed" && a[2].some((id) => place.routes.includes(id))))} routeById={p.routeById} now={p.now} />
      {!p.ready && !(live && p.missing) ? <p className="note">Checking what's coming…</p> : !sorted.length ? <p className="note">{live && p.missing ? `Live ${p.city.agencies[0].name} buses aren't available right now.` : live ? "Nothing is predicted here in the live feed right now." : "No trains are scheduled here in the next 45 minutes."}</p> : (
        <ul className="list arrivals">
          {sorted.map((g) => {
            const wait = g.next[0].time - p.now;
            return (
              <li key={`${g.route.id} ${g.head}`}>
                <button type="button" className="row" onClick={() => go({ kind: "trip", route: g.route.id, trip: g.next[0].v.trip, stop: g.next[0].stop })}>
                  <Sign city={p.city} route={g.route} head={g.next[0].v.pattern.head} />
                  <span className="row-main">
                    {g.head}
                    <small>{live && g.next[0].v.scheduled && "Scheduled, "}{g.next.length > 1 ? `then ${g.next.slice(1, 3).map((n) => minutes(n.time - p.now)).join(", ")} min` : live && !g.next[0].v.scheduled ? "no other in the feed yet" : "no other in the next 45 min"}</small>
                  </span>
                  <span className={`eta${walk !== null && walk > wait ? " eta--missed" : ""}`}>{due(wait)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** GTFS codes for how full a vehicle is. */
const FULL: Record<number, string> = { 0: "Almost empty", 1: "Many seats", 2: "Few seats", 3: "Standing room", 4: "Little standing room", 5: "Full", 6: "Not taking riders" };

const SHOWN = 5;

const BASIS: Record<Basis, string> = { live: "Live", predicted: "Predicted", scheduled: "Scheduled" };

const ago = (seconds: number) => (seconds < 90 ? `${Math.max(0, Math.round(seconds))} s ago` : `${Math.floor(seconds / 60)} min ago`);

export function TripPanel(p: Shared & {
  route: NetworkRoute | null;
  trip: Live | null;
  /** Its GPS report, which can exist when there are no predictions. */
  row: VehicleRow | null;
  lives: Live[];
  stopId: string | null;
  /** The rider picked this stop, rather than just this vehicle. */
  chosen: boolean;
  ready: boolean;
  camera: Camera;
  setCamera: (c: Camera) => void;
  showLine: () => void;
  locate: Locate;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [why, setWhy] = useState(false);
  const { route, trip: v, stopId } = p;
  const stop = stopId ? p.byStop.get(stopId) : undefined;
  if (!route || (!v && !p.ready && !p.missing)) return <p className="note">Finding your vehicle…</p>;

  const back = <Back {...p} parent={p.chosen && stop ? { kind: "stop", stop: stop.id } : { kind: "route", route: route.id, dir: v?.pattern.dir ?? 0 }} />;
  const kind = kindOf(route);
  const owner = agencyOf(p.city, route.id);
  const agency = owner.name;
  if (!v || !stop || !stopId) {
    return p.row ? (
      <>
        {back}
        <h1><Badge route={route} /> {route.name}</h1>
        <p className="note">{agency} isn't predicting this {kind}'s stops right now, so where it goes next isn't known. It may be on a detour.</p>
        <dl className="facts">
          <div><dt>Vehicle</dt><dd>{p.row[0]}</dd></div>
          <div><dt>GPS</dt><dd>{ago(p.now - p.row[6])}</dd></div>
        </dl>
        <button type="button" className="quiet" onClick={() => go({ kind: "route", route: route.id, dir: 0 })}>See the rest of the {route.short}</button>
      </>
    ) : (
      <>
        {back}
        <h1>This trip has ended</h1>
        <p className="note">{!hasTimetable(p.city, route.id) ? "It has left the live feed." : "It has reached its last station."} Go back to pick the next one.</p>
      </>
    );
  }

  const time = timeAt(v, stopId, p.now);
  const wait = time === null ? null : time - p.now;
  const later = p.lives.filter((o) => o !== v).map((o) => timeAt(o, stopId, p.now)).filter((t): t is number => t !== null && time !== null && t > time).sort((a, b) => a - b).slice(0, 2);
  const at = distanceAt(v.knots, p.now);
  const toStop = v.pattern.dist[v.pattern.stops.indexOf(stopId)] - at;
  const walk = walkTo(p.me, stop);
  const spare = walk !== null && wait !== null ? wait - walk : null;

  const name = (i: number) => withoutWay(p.byStop.get(v.pattern.stops[i])?.name ?? "");
  const last = v.pattern.stops.length - 1;
  const { next, progress, left } = between(v, at);
  const nextTime = timeAt(v, v.pattern.stops[next], p.now);
  const upcoming = v.pattern.stops.map((id, i) => ({ id, i, t: timeAt(v, id, p.now) })).slice(v.started ? next : 0);
  // Never hide a single stop behind a button that takes the same room.
  const more = upcoming.length > SHOWN + 1 ? upcoming.length - SHOWN : 0;
  const shown = all || !more ? upcoming : upcoming.slice(0, SHOWN);
  const following = p.camera === "ride";
  const here = v.started && left < 40;
  const d = detailsOf(v, p.lives, p.now);
  const train = route.mode === "subway" && !owner.varies ? trainSize(p.city, route.id) : null;

  const basis = basisOf(v, p.now);
  const source = v.scheduled
    ? `This is where the timetable puts the ${kind}. ${p.city.planned?.includes(route.id) ? `${agency}'s live feed has no usable times for this line right now` : owner.source === "either" ? (p.down.includes(owner.id) ? `${agency}'s live data isn't available right now` : `${agency} isn't sending this ${kind}'s position`) : `${agency} doesn't publish real positions`}, so a delay won't show here.`
    : basis === "live"
    ? "Movement since its last GPS report is estimated."
    : v.gpsAt
    ? `Its last GPS report is ${ago(p.now - v.gpsAt).replace(" ago", "")} old, so this is where it should be by now.`
    : v.offRoute
    ? `Its GPS isn't on the route right now, so the map shows its last GPS report. Its stops and times are ${agency}'s predictions.`
    : `${agency} doesn't share GPS for this ${kind}. Its position is worked out from ${agency}'s predicted arrivals.`;
  const eta = nextTime !== null && nextTime - p.now >= 60 ? due(nextTime - p.now) : null;

  const neighbour = (label: string, n: Neighbour | null) => n && (
    <button type="button" className="row" onClick={() => go({ kind: "trip", route: route.id, trip: n.live.trip, stop: null })}>
      <span className="row-main">{label}{headed(n.live) !== headed(v) && <small>to {headed(n.live)}</small>}</span>
      <b>{n.apart < 60 ? "<1 min" : `${Math.round(n.apart / 60)} min`}</b>
    </button>
  );

  return (
    <>
      {back}
      <h1><Sign city={p.city} route={route} head={v.pattern.head} /> to {headed(v)}</h1>

      {p.chosen && (
        <section className="hero">
          <p className="hero-time">{wait === null ? "Passed" : wait < 45 ? "Now" : due(wait)}</p>
          <p className="hero-where">{wait === null ? `It has gone by ${stop.name}` : toStop > 40 ? `to ${stop.name}, ${formatDistance(toStop)} away` : `Arriving at ${stop.name}`}</p>
        </section>
      )}
      {spare !== null && p.chosen ? (
        <p className={`leave${spare < 0 ? " leave--missed" : ""}`}>
          {spare < 0 ? "You probably won't make this one on foot." : spare < 60 ? "Leave now." : `Leave in ${minutes(spare)} min.`}
          <span> {Math.max(1, Math.round(walk! / 60))} min walk</span>
        </p>
      ) : p.chosen && wait !== null && !p.me ? (
        <p className="lead"><button type="button" className="link" onClick={() => void p.locate().then(setMessage)}>Tell me when to leave</button>{message && ` ${message}`}</p>
      ) : null}
      {p.chosen && later.length > 0 && <p className="lead">If you miss it: {later.map((t) => minutes(t - p.now)).join(" or ")} min</p>}

      <div className="now keep">
        <p className="now-label">
          {!v.started ? "Waiting to leave" : here ? "Stopped at" : "Next stop"}
          <button type="button" className={`basis basis--${basis}`} aria-expanded={why} title="Where this position comes from" onClick={() => setWhy(!why)}><i aria-hidden />{BASIS[basis]}</button>
        </p>
        <p className="now-stop">
          <b>{name(v.started ? next : 0)}</b>
          {!here && v.started && <span>{eta ?? formatDistance(left)}</span>}
        </p>
        <div className="bar" key={next} style={{ "--p": here ? 1 : v.started ? progress : 0 } as React.CSSProperties} />
        {v.started && next > 0 && !here && <p className="now-from">{eta ? `${formatDistance(left)} away, after` : "After"} {name(next - 1)}</p>}
        {why && <p className="now-why">{basis === "live" && v.gpsAt ? `Its GPS reported ${ago(p.now - v.gpsAt)}. ` : ""}{source}</p>}
      </div>

      <div className="actions keep" role="group" aria-label="Camera">
        <button type="button" className={following ? "stop" : "main"} onClick={() => p.setCamera(following ? "free" : "ride")}>{following ? "Stop following" : p.chosen ? "Follow" : `Follow this ${kind}`}</button>
        {p.chosen && <button type="button" aria-pressed={p.camera === "watch"} onClick={() => p.setCamera("watch")}>Watch it approach</button>}
        <button type="button" onClick={p.showLine}>Whole line</button>
      </div>

      <Alerts list={p.alerts.filter((a) => a[0] !== "lift" && a[2].includes(route.id))} routeById={p.routeById} now={p.now} />

      <h2>Next stops<span>Arrives</span></h2>
      <ol className="stops">
        {shown.map((s) => {
          const access = route.mode === "subway" ? reachable(p.byStop.get(s.id), route.id, s.id, p.alerts) : null;
          return (
          <li key={`${s.id} ${s.i}`}>
            <button type="button" className="row" aria-current={s.id === stopId && p.chosen ? "true" : undefined} title="Watch it approach this stop" onClick={() => swap({ kind: "trip", route: route.id, trip: v.trip, stop: s.id })}>
              <span className="row-main">{name(s.i)}{p.byStop.get(s.id)?.station && <Lines ids={p.byStop.get(s.id)!.routes} routeById={p.routeById} except={route.id} />}{access === "yes" && <Wheelchair label="Step-free" />}{access === "broken" && <small className="lift-out">Elevator out of service</small>}</span>
              {s.t !== null && <span className="row-side"><b>{due(s.t - p.now)}</b>{clock(s.t)}</span>}
            </button>
          </li>
          );
        })}
      </ol>
      {more > 0 && (
        <button type="button" className="more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer stops" : `${more} more to ${name(last)}`}
        </button>
      )}

      <h2>This {kind}</h2>
      <dl className="facts">
        <div><dt>Trip</dt><dd>{name(0)} to {name(last)}</dd></div>
        <div><dt>Progress</dt><dd>{d.done} of {d.total} stops</dd></div>
        <div><dt>{v.scheduled ? "Due at the end" : "Reaches the end"}</dt><dd>{d.about ? "about " : ""}{clock(d.ends)}</dd></div>
        {v.gpsAt && (hasSchedule(route) || hasTimetable(p.city, route.id)) && <div><dt>Timetable</dt><dd className={`is-${statusOf(v.late)}`}>{lateText(v.late)}</dd></div>}
        {train && <div><dt>Length</dt><dd>{p.city.live && route.id === "S5" ? `2 trams, ${train.metres} m` : route.id === "S6" ? `${train.metres} m tram` : `${train.cars} cars, ${train.metres} m`}</dd></div>}
        {!train && v.vehicle && <div><dt>Vehicle</dt><dd>{v.vehicle}</dd></div>}
        {p.row?.[8] !== undefined && FULL[p.row[8]] && <div><dt>On board</dt><dd>{FULL[p.row[8]]}</dd></div>}
        <div><dt>Position</dt><dd>{v.scheduled ? "From the timetable" : v.gpsAt ? `GPS, ${ago(p.now - v.gpsAt)}` : "From predicted arrivals"}</dd></div>
      </dl>
      {(d.ahead || d.behind) && <div className="neighbours">{neighbour(`${kind[0].toUpperCase()}${kind.slice(1)} ahead`, d.ahead)}{neighbour(`${kind[0].toUpperCase()}${kind.slice(1)} behind`, d.behind)}</div>}

      <p className="note">{source}</p>
    </>
  );
}
