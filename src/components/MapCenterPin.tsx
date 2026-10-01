import type { FieldTarget } from "../types";
import { ChevronLeftIcon, LocateIcon } from "./icons";

interface Props {
  target: FieldTarget;
  /** Address under the pin, or null while it is being looked up. */
  address: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  onLocate: () => void;
}

const COPY: Record<FieldTarget, { label: string; color: string }> = {
  origin: { label: "start point", color: "#3A86FF" },
  destination: { label: "destination", color: "#E63946" },
};

/** Mobile map picking: fixed centre pin, live address and a clear confirm button. */
export function MapCenterPin({ target, address, onConfirm, onCancel, onLocate }: Props) {
  const { label, color } = COPY[target];
  return (
    <div className="map-pick" role="dialog" aria-label={`Set ${label} on the map`}>
      <div className="map-pick-top">
        <button type="button" className="link-btn map-pick-cancel" onClick={onCancel}>
          <ChevronLeftIcon size={16} /> Cancel
        </button>
        <h2 className="map-pick-title">Set {label}</h2>
        <span className="map-pick-top-spacer" aria-hidden="true" />
      </div>
      <div className="map-pick-pin" aria-hidden="true">
        <svg width="40" height="52" viewBox="0 0 28 36" fill="none">
          <path
            d="M14 0C6.268 0 0 6.268 0 14c0 9.333 14 22 14 22s14-12.667 14-22C28 6.268 21.732 0 14 0z"
            fill={color}
          />
          <circle cx="14" cy="14" r="5" fill="white" />
        </svg>
        <span className="map-pick-pin-shadow" />
      </div>
      <div className="map-pick-bottom">
        <button type="button" className="map-pick-locate" onClick={onLocate}>
          <LocateIcon size={16} /> My location
        </button>
        <div className="map-pick-card">
          <p className="map-pick-address">{address ?? "Finding address…"}</p>
          <p className="map-pick-hint">Drag the map to move the pin</p>
          <button type="button" className="btn btn--accent" onClick={onConfirm}>
            Set as {label}
          </button>
        </div>
      </div>
    </div>
  );
}
