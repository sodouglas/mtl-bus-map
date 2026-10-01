import { useEffect, useState } from "react";
import { reverseGeocode } from "../geocoding";
import { shortName } from "../planning";
import type { FieldTarget } from "../types";
import { CloseIcon } from "./icons";

interface Props {
  lat: number;
  lng: number;
  onUse: (target: FieldTarget) => void;
  onDismiss: () => void;
}

/** Shown after the map's locate button finds you: offers to use the spot in the trip. */
export function LocateCard({ lat, lng, onUse, onDismiss }: Props) {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    reverseGeocode(lat, lng).then((n) => {
      if (!cancelled && n !== "Pinned location") setName(shortName(n));
    });
    return () => {
      cancelled = true;
    };
  }, [lat, lng]);

  return (
    <div className="locate-card" role="dialog" aria-label="Use your location in the trip">
      <button
        type="button"
        className="icon-btn locate-card-close"
        onClick={onDismiss}
        aria-label="Dismiss"
      >
        <CloseIcon size={12} />
      </button>
      <p className="locate-card-title">You are here</p>
      <p className="locate-card-sub">{name ? `Near ${name}` : "Finding the address…"}</p>
      <div className="locate-card-actions">
        <button type="button" className="btn btn--accent" onClick={() => onUse("origin")}>
          Use as start
        </button>
        <button type="button" className="btn" onClick={() => onUse("destination")}>
          Use as destination
        </button>
      </div>
    </div>
  );
}
