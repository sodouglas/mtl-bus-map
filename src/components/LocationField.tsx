import { useEffect, useRef, useState } from "react";
import type {
  FieldTarget,
  GeocodingResult,
  LocateState,
  SelectedLocation,
} from "../types";
import { searchLocation } from "../geocoding";
import { CloseIcon, LocateIcon, PinIcon } from "./icons";

interface Props {
  target: FieldTarget;
  location: SelectedLocation | null;
  placeholder: string;
  bbox: string;
  locate: LocateState | null;
  picking: boolean;
  onSelect: (location: SelectedLocation) => void;
  onClear: () => void;
  onUseMyLocation: () => void;
  onChooseOnMap: () => void;
  onCancelLocate: () => void;
  onCancelPick: () => void;
}

const LABEL: Record<FieldTarget, string> = {
  origin: "start point",
  destination: "destination",
};

const LOCATE_ERRORS: Record<NonNullable<LocateState["reason"]>, string> = {
  denied:
    "Allow location access for this site in your browser settings, or place a pin yourself.",
  unavailable:
    "Your device could not work out where you are. Place a pin or search for a place instead.",
  timeout:
    "Finding your location took too long. Try again, place a pin, or search for a place.",
  unsupported:
    "This browser can't share your location. Place a pin or search for a place instead.",
};

function splitName(displayName: string): { title: string; rest: string } {
  const i = displayName.indexOf(",");
  if (i === -1) return { title: displayName, rest: "" };
  return {
    title: displayName.slice(0, i),
    rest: displayName.slice(i + 1).trim(),
  };
}

export function LocationField({
  target,
  location,
  placeholder,
  bbox,
  locate,
  picking,
  onSelect,
  onClear,
  onUseMyLocation,
  onChooseOnMap,
  onCancelLocate,
  onCancelPick,
}: Props) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [results, setResults] = useState<GeocodingResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const label = LABEL[target];

  useEffect(() => {
    if (query.length < 3) return;
    const timeout = setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSearching(true);
      setSearchFailed(false);
      searchLocation(query, bbox, controller.signal)
        .then((data) => {
          setResults(data);
          setSearching(false);
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          setSearching(false);
          setSearchFailed(true);
        });
    }, 300);
    return () => clearTimeout(timeout);
  }, [query, bbox]);

  useEffect(() => {
    if (focused) inputRef.current?.focus();
  }, [focused]);

  const tooShort = query.length < 3;
  const shownResults = tooShort ? [] : results;
  const showNoResults =
    !tooShort && !searching && !searchFailed && shownResults.length === 0;

  function open() {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    setFocused(true);
  }

  function closeSoon() {
    blurTimer.current = setTimeout(() => {
      setFocused(false);
      setQuery("");
      setResults([]);
    }, 150);
  }

  function closeNow() {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    setFocused(false);
    setQuery("");
    setResults([]);
    inputRef.current?.blur();
  }

  function choose(r: GeocodingResult) {
    onSelect({
      displayName: r.displayName,
      lat: r.lat,
      lng: r.lng,
      kind: "search",
    });
    closeNow();
  }

  const marker =
    location?.kind === "current" ? (
      <span className="field-marker field-marker--locate">
        <LocateIcon size={18} />
      </span>
    ) : (
      <span className={`field-marker field-marker--${target}`} />
    );

  const loading = locate?.status === "loading";
  const failed = locate?.status === "error" ? locate : null;

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="field-row field-row--busy">
        <span className="field-spinner" aria-hidden="true" />
        <span className="field-value-text">Finding your location…</span>
        <button type="button" className="link-btn" onClick={onCancelLocate}>
          Cancel
        </button>
      </div>
    );
  } else if (picking) {
    body = (
      <div className="field-row field-row--picking">
        {marker}
        <span className="field-value-text">Choosing {label} on the map…</span>
        <button type="button" className="link-btn" onClick={onCancelPick}>
          Cancel
        </button>
      </div>
    );
  } else if (location && !focused) {
    body = (
      <div className="field-row">
        {marker}
        <button
          type="button"
          className="field-value"
          onClick={open}
          aria-label={`${location.displayName}. Change ${label}`}
        >
          <span className="field-value-text">{location.displayName}</span>
          {location.subtitle && (
            <span className="field-value-sub">{location.subtitle}</span>
          )}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onClear}
          aria-label={`Clear ${label}`}
        >
          <CloseIcon size={12} />
        </button>
      </div>
    );
  } else {
    body = (
      <div className="field-row">
        {marker}
        <input
          ref={inputRef}
          type="search"
          className="field-input"
          placeholder={location ? location.displayName : placeholder}
          aria-label={label === "destination" ? "Destination" : "Start point"}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={open}
          onBlur={closeSoon}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeNow();
            if (e.key === "Enter" && shownResults[0]) choose(shownResults[0]);
          }}
        />
        {query && (
          <button
            type="button"
            className="icon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery("");
              setResults([]);
              inputRef.current?.focus();
            }}
            aria-label="Clear search text"
          >
            <CloseIcon size={12} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`field field--${target}${focused ? " field--focused" : ""}${picking ? " field--picking" : ""}${failed ? " field--error" : ""}`}
    >
      {body}
      {failed && (
        <div className="field-error" role="alert">
          <strong>We could not get your location</strong>
          <p>{LOCATE_ERRORS[failed.reason ?? "unavailable"]}</p>
          <div className="field-error-actions">
            <button type="button" className="btn btn--primary" onClick={onChooseOnMap}>
              <PinIcon size={16} /> Choose on map
            </button>
            <button type="button" className="btn" onClick={open}>
              Search instead
            </button>
          </div>
        </div>
      )}
      {focused && !loading && !picking && (
        <div className="field-menu" role="listbox" aria-label={`Set ${label}`}>
          <button
            type="button"
            className="field-option"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              closeNow();
              onUseMyLocation();
            }}
          >
            <span className="field-option-icon field-option-icon--primary">
              <LocateIcon size={18} />
            </span>
            <span className="field-option-text">
              <strong>Use my location</strong>
              <small>Fills in where you are right now</small>
            </span>
          </button>
          <button
            type="button"
            className="field-option"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              closeNow();
              onChooseOnMap();
            }}
          >
            <span className="field-option-icon">
              <PinIcon size={18} />
            </span>
            <span className="field-option-text">
              <strong>Choose on map</strong>
              <small>Place a pin on the map</small>
            </span>
          </button>
          {(shownResults.length > 0 || searching || searchFailed || showNoResults) && (
            <div className="field-menu-label">Suggestions</div>
          )}
          {shownResults.map((r) => {
            const { title, rest } = splitName(r.displayName);
            return (
              <button
                key={r.placeId}
                type="button"
                className="field-option"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(r)}
              >
                <span className="field-option-icon">
                  <PinIcon size={16} />
                </span>
                <span className="field-option-text">
                  <strong>{title}</strong>
                  {rest && <small>{rest}</small>}
                </span>
              </button>
            );
          })}
          {searching && <div className="field-menu-note">Searching…</div>}
          {searchFailed && (
            <div className="field-menu-note">
              Search is not working right now. Check your connection, or choose on the map.
            </div>
          )}
          {showNoResults && (
            <div className="field-menu-note">
              No places found. Try a street or station name.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
