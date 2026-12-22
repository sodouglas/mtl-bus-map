import { useMemo, useState } from "react";
import type { Mode, NetworkRoute, Snapshot, VehicleRow } from "../../shared/liveTypes";
import { ink } from "./badges";
import { CITIES, type City } from "./cities";
import { along, between, distanceAt, metres, statusOf, timeAt, type Gap, type Live } from "./motion";
import { hasSchedule, MODE_COLOR, formatDistance, type Camera } from "./scene";
import { headed, type Place } from "./stations";
import { goBack, swap } from "./trail";
import { go, parseView, type View } from "./view";

export interface Me {
  lon: number;
  lat: number;
}

interface Shared {
  city: City;
  now: number;
  me: Me | null;
  routeById: Map<string, NetworkRoute>;
  byStop: Map<string, Place>;
  failing: boolean;
  /** The view that Back returns to. Null when the page was opened on this one. */
  from: string | null;
}

const minutes = (s: number) => Math.max(0, Math.floor(s / 60));
const due = (s: number) => (s < 45 ? "now" : `${Math.max(1, minutes(s))} min`);
/** Streets aren't straight lines: 1.3 is a common detour factor, 1.25 m/s an easy pace. */
const walkSeconds = (m: number) => (m * 1.3) / 1.25;

const compass = (head: string) => /^(North|South|East|West)\b/.exec(head)?.[1] ?? null;

function lateText(late: number): string {
  const m = Math.round(Math.abs(late) / 60);
  const s = statusOf(late);
  return s === "ontime" || m === 0 ? "On time" : `${m} min ${s}`;
}

function Badge({ route }: { route: NetworkRoute }) {
  return (
    <span className={`badge badge--${route.mode}`} style={{ background: route.color, color: ink(route.color) }}>
      {route.short}
    </span>
  );
}

/** The lines at a station, or the route numbers at a stop. */
function Lines({ ids, routeById, except }: { ids: string[]; routeById: Map<string, NetworkRoute>; except?: string }) {
  const routes = ids.filter((id) => id !== except).flatMap((id) => routeById.get(id) ?? []);
  return routes.length ? <span className="lines">{routes.slice(0, 5).map((r) => <Badge key={r.id} route={r} />)}</span> : null;
}

const KIND: Record<Mode, string> = { subway: "train", streetcar: "streetcar", bus: "bus" };

/** Returns to the view the rider came from, named so they know which. `parent` is for shared links. */
function Back({ parent, from, routeById, byStop }: Shared & { parent: View }) {
  const to = from === null ? parent : parseView(from);
  const route = to.kind === "route" || to.kind === "trip" ? routeById.get(to.route) : undefined;
  const name =
    to.kind === "city" ? "City"
    : to.kind === "stop" ? byStop.get(to.stop)?.name
    : route && (to.kind === "route" ? `${route.short} ${route.name}` : `${route.short} ${KIND[route.mode]}`);
  return (
    <button type="button" className="back" onClick={() => goBack(parent)}>
      <span aria-hidden>←</span> {name ?? "Back"}
    </button>
  );
}

function Fresh({ city, asOf, now, failing }: { city: City; asOf: number | undefined; now: number; failing: boolean }) {
  if (!city.live) return <p className="fresh">Scheduled times, not live. {city.agency} doesn't publish where its metro trains are, so delays and closures won't show here.</p>;
  if (!asOf) return <p className="fresh">{failing ? "Can't reach the live feed. Retrying." : "Connecting to the live feed…"}</p>;
  const age = Math.max(0, Math.round(now - asOf));
  return (
    <p className={`fresh${failing || age > 120 ? " fresh--old" : ""}`}>
      <i aria-hidden /> {failing ? "Live feed interrupted. " : ""}TTC data from {age < 90 ? `${age} s` : `${minutes(age)} min`} ago
    </p>
  );
}

const MODES: [Mode, string][] = [["subway", "Trains"], ["streetcar", "Streetcars"], ["bus", "Buses"]];

export function CityPanel(p: Shared & {
  routes: NetworkRoute[];
  places: Place[];
  vehicles: Snapshot<VehicleRow> | undefined;
  trains: number;
  hidden: Set<Mode>;
  setHidden: (m: Set<Mode>) => void;
  locate: (show?: boolean) => Promise<string | null>;
  query: string;
  setQuery: (q: string) => void;
  /** Frames the whole city again. */
  showCity: () => void;
  onHelp: () => void;
  ready: boolean;
}) {
  const { query } = p;
  const [message, setMessage] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c: Record<Mode, number> = { subway: p.trains, streetcar: 0, bus: 0 };
    for (const r of p.vehicles?.rows ?? []) c[p.routeById.get(r[1])?.mode ?? "bus"]++;
    return c;
  }, [p.vehicles, p.trains, p.routeById]);

  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const all = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    return {
      routes: p.routes.filter((r) => all(`${r.short} ${r.name}`)).sort((a, b) => Number(b.short === query.trim()) - Number(a.short === query.trim())).slice(0, 6),
      places: p.places.filter((s) => all(s.name)).slice(0, 12),
    };
  }, [query, p.routes, p.places]);

  const nearby = useMemo(() => {
    if (!p.me) return null;
    const { lon, lat } = p.me;
    return p.places.map((s) => ({ s, m: metres(lon, lat, s.lon, s.lat) })).sort((a, b) => a.m - b.m).slice(0, 5);
  }, [p.me, p.places]);

  const toggle = (m: Mode) => {
    const next = new Set(p.hidden);
    if (!next.delete(m)) next.add(m);
    p.setHidden(next);
  };
  const placeRow = (s: Place, m?: number) => (
    <li key={s.id}>
      <button type="button" className="row" onClick={() => go({ kind: "stop", stop: s.id })}>
        <span className="row-main">{s.name}<Lines ids={s.routes} routeById={p.routeById} /></span>
        {m !== undefined && <span className="row-side">{formatDistance(m)}</span>}
      </button>
    </li>
  );
  const day = p.routes.filter((r) => r.mode !== "bus" && !/^3\d\d$/.test(r.short) && !(p.city.live && r.id === "S5"));

  return (
    <>
      <div className="tabs cities" role="group" aria-label="City">
        {Object.values(CITIES).map((c) => (
          <button key={c.id} type="button" aria-pressed={c === p.city} onClick={() => (c === p.city ? p.showCity() : go({ kind: "city" }, c))}>{c.name}</button>
        ))}
      </div>
      <h1>{p.city.live ? `${p.city.name}, right now` : `${p.city.name} metro, on schedule`}</h1>
      {!p.city.live && (
        <p className="lead">{p.trains ? <><b>{p.trains} trains</b> should be running right now.</> : p.ready ? "No trains are scheduled right now." : "Loading the timetable…"}</p>
      )}
      {p.city.live && <div className="modes" role="group" aria-label="Show or hide">
        {MODES.map(([m, label]) => (
          <button key={m} type="button" aria-pressed={!p.hidden.has(m)} onClick={() => toggle(m)}>
            <i style={{ background: MODE_COLOR[m] }} aria-hidden />
            <b>{p.vehicles ? counts[m].toLocaleString("en-CA") : "–"}</b> {label}
          </button>
        ))}
      </div>}
      <input type="search" value={query} onChange={(e) => p.setQuery(e.target.value)} placeholder={p.city.live ? "Your stop or route" : "Your station or line"} aria-label="Search for a stop or route" />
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
          {!found.routes.length && !found.places.length && <li className="note">Nothing matches. Try a name like “{p.city.live ? "Spadina" : "Berri"}”.</li>}
        </ul>
      ) : (
        <>
          {nearby ? (
            <>
              <h2>{p.city.live ? "Closest stops" : "Closest stations"}</h2>
              <ul className="list">{nearby.map(({ s, m }) => placeRow(s, m))}</ul>
            </>
          ) : <button type="button" className="primary" onClick={() => void p.locate(true).then(setMessage)}>{p.city.live ? "Show stops near me" : "Show stations near me"}</button>}
          {message && <p className="note" role="status">{message}</p>}
          <h2>Lines</h2>
          <ul className="list">
            {day.filter((r) => r.mode === "subway").map((r) => (
              <li key={r.id}>
                <button type="button" className="row" onClick={() => go({ kind: "route", route: r.id, dir: 0 })}>
                  <Badge route={r} />
                  <span className="row-main">{r.name.replace(/^Line \d+ /, "")}</span>
                </button>
              </li>
            ))}
          </ul>
          {p.city.live && (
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
        </>
      )}
      <Fresh city={p.city} asOf={p.vehicles?.t} now={p.now} failing={p.failing} />
      {p.city.live && <button type="button" className="link" onClick={p.onHelp}>How this works</button>}
    </>
  );
}

export function RoutePanel(p: Shared & { route: NetworkRoute | null; dir: number; lives: Live[]; all: Live[]; gaps: Gap[]; ready: boolean; asOf: number | undefined }) {
  const { route } = p;
  if (!route) return <p className="note">Loading route…</p>;

  const label = (dir: number) => {
    const some = p.all.find((v) => v.pattern.dir === dir);
    return some ? (compass(some.pattern.head) ? `${compass(some.pattern.head)}bound` : `To ${headed(some)}`) : `Direction ${dir + 1}`;
  };
  const timed = hasSchedule(route, p.city);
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
      <h1><Badge route={route} /> {route.name}</h1>
      <div className="tabs" role="group" aria-label="Direction">
        {[0, 1].map((d) => (
          <button key={d} type="button" aria-pressed={p.dir === d} onClick={() => swap({ kind: "route", route: route.id, dir: d })}>{label(d)}</button>
        ))}
      </div>
      {!p.ready ? <p className="note">Finding vehicles…</p> : !p.lives.length ? <p className="note">{p.all.length ? "Nothing is running this way right now." : "TTC isn't sending current predictions for this route, so we can't show its vehicles. It may still be running."}</p> : (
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
                    <span className="row-main">{stop?.name ?? "On route"}<small>to {headed(v)}</small></span>
                    <span className="row-side">{timed ? lateText(v.late) : due(next[1] - p.now)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {waiting > 0 && <p className="note">{p.city.live ? `${waiting} more waiting to leave the first stop.` : `${waiting} more leave in the next 45 min.`}</p>}
        </>
      )}
      <Fresh city={p.city} asOf={p.asOf} now={p.now} failing={p.failing} />
    </>
  );
}

export function StopPanel(p: Shared & { place: Place | null; lives: Map<string, Live[]>; ready: boolean; locate: (show?: boolean) => Promise<string | null>; asOf: number | undefined }) {
  const [message, setMessage] = useState<string | null>(null);
  const { place } = p;
  if (!place) return <p className="note">Loading stop…</p>;

  const groups = new Map<string, { route: NetworkRoute; head: string; next: { v: Live; time: number; stop: string }[] }>();
  for (const [id, list] of p.lives) {
    const route = p.routeById.get(id);
    if (!route) continue;
    for (const v of list) {
      // The last stop is where people get off, not where they board.
      const stop = v.pattern.stops.find((id) => place.platforms.includes(id));
      if (!stop || v.pattern.stops[v.pattern.stops.length - 1] === stop) continue;
      const time = timeAt(v, stop, p.now);
      if (time === null) continue;
      const key = `${id} ${headed(v)}`;
      if (!groups.has(key)) groups.set(key, { route, head: headed(v), next: [] });
      groups.get(key)!.next.push({ v, time, stop });
    }
  }
  const sorted = [...groups.values()];
  sorted.forEach((g) => g.next.sort((a, b) => a.time - b.time));
  sorted.sort((a, b) => a.next[0].time - b.next[0].time);
  const walk = p.me && walkSeconds(metres(p.me.lon, p.me.lat, place.lon, place.lat));

  return (
    <>
      <Back {...p} parent={{ kind: "city" }} />
      <h1>{place.name}</h1>
      <Lines ids={place.routes} routeById={p.routeById} />
      {walk !== null ? <p className="lead">About {Math.max(1, Math.round(walk / 60))} min walk from you</p> : (
        <p className="lead"><button type="button" className="link" onClick={() => void p.locate().then(setMessage)}>Add your walking time</button>{message && ` ${message}`}</p>
      )}
      {!p.ready ? <p className="note">Checking what's coming…</p> : !sorted.length ? <p className="note">{p.city.live ? "Nothing is predicted here in the live feed right now." : "No trains are scheduled here in the next 45 minutes."}</p> : (
        <ul className="list arrivals">
          {sorted.map((g) => {
            const wait = g.next[0].time - p.now;
            return (
              <li key={`${g.route.id} ${g.head}`}>
                <button type="button" className="row" onClick={() => go({ kind: "trip", route: g.route.id, trip: g.next[0].v.trip, stop: g.next[0].stop })}>
                  <Badge route={g.route} />
                  <span className="row-main">
                    {g.head}
                    <small>{g.next.length > 1 ? `then ${g.next.slice(1, 3).map((n) => minutes(n.time - p.now)).join(", ")} min` : p.city.live ? "no other in the feed yet" : "no other in the next 45 min"}</small>
                  </span>
                  <span className={`eta${walk !== null && walk > wait ? " eta--missed" : ""}`}>{due(wait)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Fresh city={p.city} asOf={p.asOf} now={p.now} failing={p.failing} />
    </>
  );
}

const SHOWN = 6;

export function TripPanel(p: Shared & {
  route: NetworkRoute | null;
  trip: Live | null;
  lives: Live[];
  stopId: string | null;
  /** The rider picked this stop, rather than just this vehicle. */
  chosen: boolean;
  ready: boolean;
  camera: Camera;
  setCamera: (c: Camera) => void;
  showLine: () => void;
  locate: (show?: boolean) => Promise<string | null>;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const { route, trip: v, stopId } = p;
  const stop = stopId ? p.byStop.get(stopId) : undefined;
  if (!route || (!v && !p.ready)) return <p className="note">Finding your vehicle…</p>;

  const back = <Back {...p} parent={p.chosen && stop ? { kind: "stop", stop: stop.id } : { kind: "route", route: route.id, dir: v?.pattern.dir ?? 0 }} />;
  if (!v || !stop || !stopId) {
    return (
      <>
        {back}
        <h1>This trip has ended</h1>
        <p className="note">{p.city.live ? "It has left the live feed." : "It has reached its last station."} Go back to pick the next one.</p>
      </>
    );
  }

  const time = timeAt(v, stopId, p.now);
  const wait = time === null ? null : time - p.now;
  const later = p.lives.filter((o) => o !== v).map((o) => timeAt(o, stopId, p.now)).filter((t): t is number => t !== null && time !== null && t > time).sort((a, b) => a - b).slice(0, 2);
  const at = distanceAt(v.knots, p.now);
  const toStop = v.pattern.dist[v.pattern.stops.indexOf(stopId)] - at;
  const walk = p.me && walkSeconds(metres(p.me.lon, p.me.lat, stop.lon, stop.lat));
  const spare = walk !== null && wait !== null ? wait - walk : null;

  const name = (i: number) => p.byStop.get(v.pattern.stops[i])?.name ?? "";
  const { next, progress, left } = between(v, at);
  const nextTime = timeAt(v, v.pattern.stops[next], p.now);
  const ahead = v.pattern.stops.map((id, i) => ({ id, i, t: timeAt(v, id, p.now) })).slice(v.started ? next : 0);
  // Never hide a single stop behind a button that takes the same room.
  const more = ahead.length > SHOWN + 1 ? ahead.length - SHOWN : 0;
  const shown = all || !more ? ahead : ahead.slice(0, SHOWN);
  const onMap = Number.isFinite(along(v.shape, at).lon);
  const following = p.camera === "ride";

  const state = !v.started
    ? <><b>Waiting</b> to leave {name(0)}</>
    : left < 40
    ? <><b>At {name(next)}</b></>
    : <><b>Next {name(next)}</b> · {formatDistance(left)}{nextTime !== null && ` · ${nextTime - p.now < 60 ? "under 1 min" : due(nextTime - p.now)}`}</>;

  return (
    <div style={{ "--c": route.color } as React.CSSProperties}>
      {back}
      <h1><Badge route={route} /> to {headed(v)}</h1>

      {p.chosen && (
        <section className="hero">
          <p className="hero-time">{wait === null ? "Passed" : due(wait)}</p>
          <p className="hero-where">{wait === null ? `It has gone by ${stop.name}.` : toStop > 40 ? `to ${stop.name}, ${formatDistance(toStop)} away` : `Arriving at ${stop.name}`}</p>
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

      <p className="state">{state}</p>
      {onMap && v.started && next > 0 && (
        <div className="between">
          <div className="bar" key={next} style={{ "--p": progress } as React.CSSProperties} />
          <span>{name(next - 1)}</span>
          <span>{name(next)}</span>
        </div>
      )}
      {v.scheduled && <p className="hero-kind">Scheduled, not live</p>}

      <div className="actions" role="group" aria-label="Camera">
        <button type="button" className={following ? "" : "main"} onClick={() => p.setCamera(following ? "free" : "ride")}>{following ? "Stop following" : "Follow"}</button>
        {p.chosen && <button type="button" aria-pressed={p.camera === "watch"} onClick={() => p.setCamera("watch")}>Watch it approach</button>}
        <button type="button" onClick={p.showLine}>Whole line</button>
      </div>

      <h2>Next stops</h2>
      <ol className="stops">
        {shown.map((s) => (
          <li key={`${s.id} ${s.i}`}>
            <button type="button" className="row" aria-current={s.id === stopId && p.chosen ? "true" : undefined} title="Watch it approach this stop" onClick={() => swap({ kind: "trip", route: route.id, trip: v.trip, stop: s.id })}>
              <span className="row-main">{name(s.i)}{p.byStop.get(s.id)?.station && <Lines ids={p.byStop.get(s.id)!.routes} routeById={p.routeById} except={route.id} />}</span>
              <span className="row-side">{s.t !== null && due(s.t - p.now)}</span>
            </button>
          </li>
        ))}
      </ol>
      {more > 0 && (
        <button type="button" className="more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer stops" : `${more} more stops to ${name(v.pattern.stops.length - 1)}`}
        </button>
      )}

      <p className="fresh">
        {v.scheduled
          ? <>This is where the timetable puts the train. {p.city.agency} doesn't publish real positions, so a delay won't show here. Times are to the nearest minute.</>
          : v.gpsAt
          ? <><i aria-hidden /> GPS from {Math.max(0, Math.round(p.now - v.gpsAt))} s ago. Movement since then is estimated. {lateText(v.late)}.</>
          : <>{v.offRoute ? "Its GPS isn't on the route right now." : `No GPS for this ${route.mode === "subway" ? "train" : "vehicle"}.`} Position is estimated from TTC's predicted arrivals.</>}
      </p>
    </div>
  );
}
