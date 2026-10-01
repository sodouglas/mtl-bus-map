import type { ReactNode } from "react";
import type { FieldTarget, SelectedLocation } from "../types";
import type { PlanMatch, WidenSuggestion } from "../planning";
import { FEW_RESULTS, shortName } from "../planning";
import { haversineDistance } from "../geometry";
import { ResultCard } from "./ResultCard";
import { WalkDistance } from "./WalkDistance";
import { ChevronLeftIcon, ChevronRightIcon } from "./icons";

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

interface Props {
  origin: SelectedLocation | null;
  destination: SelectedLocation | null;
  originRadius: number;
  destinationRadius: number;
  separateRadii: boolean;
  onSeparateRadiiChange: (separate: boolean) => void;
  onOriginRadius: (r: number) => void;
  onDestinationRadius: (r: number) => void;
  /** Routes for the current search, shortest walk first. */
  matches: PlanMatch[];
  colorMap: Map<string, string>;
  showAgency: boolean;
  widen: WidenSuggestion | null;
  nearCounts: { origin: number; destination: number };
  /** When set, results are limited to routes near that one endpoint. */
  nearOnly: FieldTarget | null;
  onNearOnly: (target: FieldTarget | null) => void;
  onWiden: (radius: number) => void;
  focusedRouteId: string | null;
  onFocusRoute: (id: string | null) => void;
  /** Inputs are collapsed to a summary (mobile, after searching). */
  compactInputs: boolean;
  onEditInputs: () => void;
  locationForm: ReactNode;
  onClear: () => void;
  onBrowse: () => void;
  showStops: boolean;
  onToggleShowStops: () => void;
}

function TripSummary({
  origin,
  destination,
  onEdit,
}: {
  origin: SelectedLocation | null;
  destination: SelectedLocation | null;
  onEdit: () => void;
}) {
  return (
    <div className="trip-summary">
      <div className="trip-summary-lines">
        {origin && (
          <div className="trip-summary-line">
            <span className="field-marker field-marker--origin" />
            <span className="trip-summary-name">{shortName(origin.displayName)}</span>
          </div>
        )}
        {destination && (
          <div className="trip-summary-line">
            <span className="field-marker field-marker--destination" />
            <span className="trip-summary-name">{shortName(destination.displayName)}</span>
          </div>
        )}
      </div>
      <button type="button" className="link-btn" onClick={onEdit}>
        Edit
      </button>
    </div>
  );
}

function stopsForDetail(match: PlanMatch) {
  const stops = match.route.stops;
  const out: { name: string; kind: "board" | "exit" | "between" | "near" }[] = [];
  if (match.exitStop && match.boardIndex >= 0 && match.exitIndex >= 0) {
    const lo = Math.min(match.boardIndex, match.exitIndex);
    const hi = Math.max(match.boardIndex, match.exitIndex);
    let slice = stops.slice(lo, hi + 1);
    if (match.reversed) slice = [...slice].reverse();
    slice.forEach((s, i) =>
      out.push({
        name: s.name,
        kind: i === 0 ? "board" : i === slice.length - 1 ? "exit" : "between",
      }),
    );
    return out;
  }
  const start = Math.max(0, match.boardIndex - 2);
  stops.slice(start, start + 14).forEach((s, i) =>
    out.push({ name: s.name, kind: start + i === match.boardIndex ? "board" : "near" }),
  );
  return out;
}

function StopsList({ match }: { match: PlanMatch }) {
  const stops = stopsForDetail(match);
  if (stops.length === 0) return null;
  const twoEnds = !!match.exitStop;
  return (
    <section className="stops-list" aria-label="Stops on this route">
      <h3 className="section-label">
        {twoEnds ? `${plural(stops.length, "stop")} from board to exit` : "Stops near you"}
      </h3>
      <ol>
        {stops.map((s, i) => (
          <li key={`${s.name}-${i}`} className={`stops-item stops-item--${s.kind}`}>
            <span className="stops-dot" />
            <span className="stops-name">{s.name}</span>
            {s.kind === "board" && <span className="stops-tag stops-tag--board">{twoEnds ? "Board" : "Nearest"}</span>}
            {s.kind === "exit" && <span className="stops-tag stops-tag--exit">Exit</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function EmptyState({
  origin,
  destination,
  originRadius,
  destinationRadius,
  widen,
  nearCounts,
  onWiden,
  onNearOnly,
  onBrowse,
}: {
  origin: SelectedLocation;
  destination: SelectedLocation;
  originRadius: number;
  destinationRadius: number;
  widen: WidenSuggestion | null;
  nearCounts: { origin: number; destination: number };
  onWiden: (r: number) => void;
  onNearOnly: (t: FieldTarget) => void;
  onBrowse: () => void;
}) {
  const options: { key: string; title: string; sub: string; run: () => void }[] = [];
  if (widen) {
    options.push({
      key: "widen",
      title: `Increase to ${widen.radius} m`,
      sub: `${plural(widen.count, "route")} connect at this distance`,
      run: () => onWiden(widen.radius),
    });
  }
  if (nearCounts.origin > 0) {
    options.push({
      key: "origin",
      title: `See routes near ${shortName(origin.displayName)}`,
      sub: `${plural(nearCounts.origin, "route")} within ${originRadius} m`,
      run: () => onNearOnly("origin"),
    });
  }
  if (nearCounts.destination > 0) {
    options.push({
      key: "destination",
      title: `See routes near ${shortName(destination.displayName)}`,
      sub: `${plural(nearCounts.destination, "route")} within ${destinationRadius} m`,
      run: () => onNearOnly("destination"),
    });
  }
  return (
    <div className="plan-empty">
      <div className="notice notice--warn" role="status">
        <strong>No direct route between these places</strong>
        <p>
          Routely shows routes that pass within your walking distance of both
          places. It does not plan trips with transfers yet.
        </p>
      </div>
      {options.length > 0 ? (
        <>
          <h3 className="section-label">Try one of these</h3>
          <ul className="suggest-list">
            {options.map((o) => (
              <li key={o.key}>
                <button type="button" className="suggest" onClick={o.run}>
                  <span className="suggest-text">
                    <strong>{o.title}</strong>
                    <small>{o.sub}</small>
                  </span>
                  <ChevronRightIcon size={16} />
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="plan-empty-hint">
          No routes pass near either place. Try a different place, or{" "}
          <button type="button" className="link-btn" onClick={onBrowse}>
            browse all routes
          </button>
          .
        </p>
      )}
    </div>
  );
}

export function PlanPanel(props: Props) {
  const {
    origin,
    destination,
    originRadius,
    destinationRadius,
    matches,
    colorMap,
    showAgency,
    widen,
    nearCounts,
    nearOnly,
    focusedRouteId,
  } = props;

  const hasEither = !!(origin || destination);
  const tripMode = !!(origin && destination) && !nearOnly;
  const focused = focusedRouteId
    ? (matches.find((m) => m.route.id === focusedRouteId) ?? null)
    : null;
  const variant = tripMode ? "trip" : "near";
  const nearLoc =
    nearOnly === "origin" ? origin : nearOnly === "destination" ? destination : (origin ?? destination);

  const walk = (compact: boolean) => (
    <WalkDistance
      originRadius={originRadius}
      destinationRadius={destinationRadius}
      hasDestination={!!(origin && destination)}
      separate={props.separateRadii}
      onSeparateChange={props.onSeparateRadiiChange}
      onOriginChange={props.onOriginRadius}
      onDestinationChange={props.onDestinationRadius}
      compact={compact}
      onExpand={props.onEditInputs}
    />
  );

  const showStopsToggle = (
    <label className="check-row">
      <input
        type="checkbox"
        className="sr-only"
        checked={props.showStops}
        onChange={props.onToggleShowStops}
      />
      <span className="check-box" aria-hidden="true" />
      Show all stops on the map
    </label>
  );

  // ---- Route detail ----
  if (focused) {
    return (
      <div className="plan">
        <TripSummary origin={origin} destination={destination} onEdit={() => { props.onFocusRoute(null); props.onEditInputs(); }} />
        {walk(true)}
        <button type="button" className="back-btn" onClick={() => props.onFocusRoute(null)}>
          <ChevronLeftIcon size={16} /> All {plural(matches.length, "route")}
        </button>
        <ResultCard
          match={focused}
          color={colorMap.get(focused.route.id) ?? focused.route.color}
          variant={variant}
          showAgency={showAgency}
          active
        />
        <StopsList match={focused} />
        {showStopsToggle}
      </div>
    );
  }

  // ---- List view ----
  let results: ReactNode = null;
  if (!hasEither) {
    results = (
      <div className="notice" role="status">
        <strong>Where are you going?</strong>
        <p>
          Enter a start point and a destination to see the routes that connect
          them. Or{" "}
          <button type="button" className="link-btn" onClick={props.onBrowse}>
            browse all routes
          </button>
          .
        </p>
      </div>
    );
  } else if (
    tripMode &&
    haversineDistance(origin!.lat, origin!.lng, destination!.lat, destination!.lng) < 50
  ) {
    results = (
      <div className="notice notice--warn" role="status">
        <strong>Start and destination are the same place</strong>
        <p>Choose a different destination to see routes between two places.</p>
      </div>
    );
  } else if (tripMode && matches.length === 0) {
    results = (
      <EmptyState
        origin={origin!}
        destination={destination!}
        originRadius={originRadius}
        destinationRadius={destinationRadius}
        widen={widen}
        nearCounts={nearCounts}
        onWiden={props.onWiden}
        onNearOnly={props.onNearOnly}
        onBrowse={props.onBrowse}
      />
    );
  } else {
    const radius = nearOnly === "destination" ? destinationRadius : originRadius;
    const missing = origin ? "destination" : "start point";
    const head = tripMode
      ? { title: `${plural(matches.length, "route")} connect these places`, sub: "Sorted by shortest walk" }
      : {
          title: nearLoc ? `Routes near ${shortName(nearLoc.displayName)}` : "Routes nearby",
          sub: nearOnly
            ? `Within ${radius} m`
            : `Within ${radius} m · add a ${missing} to narrow`,
        };
    results = (
      <>
        {nearOnly && (
          <button type="button" className="back-btn" onClick={() => props.onNearOnly(null)}>
            <ChevronLeftIcon size={16} /> Back to trip results
          </button>
        )}
        <div className="results-head">
          <div>
            <h2 className="results-title">{head.title}</h2>
            <p className="results-sub">{head.sub}</p>
          </div>
          <button type="button" className="link-btn" onClick={props.onClear}>
            Clear
          </button>
        </div>
        {matches.length === 0 && (
          <div className="notice" role="status">
            <strong>No routes within {radius} m</strong>
            <p>
              {widen
                ? `Try a longer walk: ${plural(widen.count, "route")} within ${widen.radius} m.`
                : "Try a different place, or browse all routes."}
            </p>
            {widen && (
              <button type="button" className="btn" onClick={() => props.onWiden(widen.radius)}>
                Increase to {widen.radius} m
              </button>
            )}
          </div>
        )}
        <ul className="result-list">
          {matches.map((m) => (
            <li key={m.route.id}>
              <ResultCard
                match={m}
                color={colorMap.get(m.route.id) ?? m.route.color}
                variant={variant}
                showAgency={showAgency}
                onSelect={() => props.onFocusRoute(m.route.id)}
              />
            </li>
          ))}
        </ul>
        {tripMode && matches.length > 0 && matches.length < FEW_RESULTS && widen && (
          <div className="widen-hint">
            <span>
              {plural(widen.extra, "more route")} if you walk up to {widen.radius} m
            </span>
            <button type="button" className="link-btn" onClick={() => props.onWiden(widen.radius)}>
              Show
            </button>
          </div>
        )}
        {matches.length > 0 && showStopsToggle}
      </>
    );
  }

  return (
    <div className="plan">
      {props.compactInputs && hasEither ? (
        <>
          <TripSummary origin={origin} destination={destination} onEdit={props.onEditInputs} />
          {walk(true)}
        </>
      ) : (
        <>
          {props.locationForm}
          {walk(false)}
        </>
      )}
      <div className="plan-results">{results}</div>
    </div>
  );
}
