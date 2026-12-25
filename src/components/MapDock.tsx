import { useEffect, useState } from "react";
import type { Following } from "../live/whereabouts";

interface Props {
  /** The live map of the same city. */
  liveMap: string;
  /** Resolves to a message for the rider, or null when all is well. */
  follow: () => Promise<string | null>;
  following: Following;
  zoom: (by: 1 | -1) => void;
  onHelp: () => void;
}

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** The bar along the bottom, in the place of the live map's. */
export function MapDock({ liveMap, follow, following, zoom, onHelp }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(id);
  }, [message]);

  const find = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setMessage(await follow());
    setBusy(false);
  };

  return (
    <footer className="dock">
      <p className="dock-message" role="status">{message}</p>
      <a className="near" href={liveMap}>
        Live map
        <svg width="15" height="15" viewBox="0 0 24 24" {...stroke} aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </a>
      <button type="button" className={`icon${following === "off" ? "" : " icon--me"}`} onClick={() => void find()} aria-busy={busy} aria-pressed={following === "on"} aria-label="Follow my location" title={following === "on" ? "Stop following my location" : "Follow my location"}>
        <svg viewBox="0 0 24 24" {...stroke} aria-hidden>
          <circle cx="12" cy="12" r="6.5" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
          <path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" />
        </svg>
      </button>
      <span className="status status--planned"><i aria-hidden />Routes only<span>, no live times</span></span>
      <button type="button" className="icon zoom" onClick={() => zoom(-1)} aria-label="Zoom out" title="Zoom out">
        <svg viewBox="0 0 24 24" {...stroke} aria-hidden><path d="M5 12h14" /></svg>
      </button>
      <button type="button" className="icon zoom" onClick={() => zoom(1)} aria-label="Zoom in" title="Zoom in">
        <svg viewBox="0 0 24 24" {...stroke} aria-hidden><path d="M12 5v14M5 12h14" /></svg>
      </button>
      <button type="button" className="icon" onClick={onHelp} aria-label="How this map works" title="How this map works">
        <svg viewBox="0 0 24 24" {...stroke} aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5.5M12 7.6v.1" />
        </svg>
      </button>
    </footer>
  );
}
