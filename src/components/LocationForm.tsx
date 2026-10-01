import type {
  FieldTarget,
  LocateState,
  SelectedLocation,
} from "../types";
import { LocationField } from "./LocationField";
import { LocateIcon, PinIcon, SwapIcon } from "./icons";

interface Props {
  origin: SelectedLocation | null;
  destination: SelectedLocation | null;
  bbox: string;
  locate: LocateState | null;
  pinModeActive: boolean;
  pinTarget: FieldTarget;
  onSelect: (target: FieldTarget, location: SelectedLocation) => void;
  onClear: (target: FieldTarget) => void;
  onSwap: () => void;
  onUseMyLocation: (target: FieldTarget) => void;
  onChooseOnMap: (target: FieldTarget) => void;
  onCancelLocate: () => void;
  onCancelPick: () => void;
}

export function LocationForm({
  origin,
  destination,
  bbox,
  locate,
  pinModeActive,
  pinTarget,
  onSelect,
  onClear,
  onSwap,
  onUseMyLocation,
  onChooseOnMap,
  onCancelLocate,
  onCancelPick,
}: Props) {
  // The quick buttons fill the next empty field: start point first.
  const nextTarget: FieldTarget | null = !origin
    ? "origin"
    : !destination
      ? "destination"
      : null;
  const nextLabel = nextTarget === "destination" ? "destination" : "start point";

  const fieldFor = (target: FieldTarget) => (
    <LocationField
      target={target}
      location={target === "origin" ? origin : destination}
      placeholder={target === "origin" ? "Start point" : "Where to?"}
      bbox={bbox}
      locate={locate?.target === target ? locate : null}
      picking={pinModeActive && pinTarget === target}
      onSelect={(loc) => onSelect(target, loc)}
      onClear={() => onClear(target)}
      onUseMyLocation={() => onUseMyLocation(target)}
      onChooseOnMap={() => onChooseOnMap(target)}
      onCancelLocate={onCancelLocate}
      onCancelPick={onCancelPick}
    />
  );

  return (
    <div className="loc-form">
      <div className="loc-box">
        <div className="loc-fields">
          {fieldFor("origin")}
          <div className="loc-divider" />
          {fieldFor("destination")}
        </div>
        <button
          type="button"
          className="swap-btn"
          onClick={onSwap}
          disabled={!origin && !destination}
          aria-label="Swap start point and destination"
        >
          <SwapIcon size={18} />
          <span>Swap</span>
        </button>
      </div>
      {nextTarget && (
        <div className="loc-quick">
          <button
            type="button"
            className="btn"
            onClick={() => onUseMyLocation(nextTarget)}
            title={`Use my location as the ${nextLabel}`}
          >
            <LocateIcon size={16} /> My location
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onChooseOnMap(nextTarget)}
            title={`Choose the ${nextLabel} on the map`}
          >
            <PinIcon size={16} /> Choose on map
          </button>
        </div>
      )}
    </div>
  );
}
