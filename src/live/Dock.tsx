import { useEffect, useState, type Ref } from "react";
import { STALE_AFTER } from "./motion";
import type { Locate } from "./panels";
import type { Following } from "./whereabouts";
import { zoned } from "./zone";

const clock = zoned("en-CA", { hour: "numeric", minute: "2-digit" });
const date = zoned("en-CA", { weekday: "short", month: "short", day: "numeric" });

/** Where what's on screen comes from. "mixed" is Montréal and Vancouver: buses are live and trains are not, except that exo's may be ("mixed+"). */
export type Source = "live" | "mixed" | "mixed+" | "planned" | "none";

/** Whether what's on the map is live, in a few words. */
export function Status({ agency, source, now, asOf, failing, slowest = STALE_AFTER }: { agency: string; slowest?: number; source: Source; now: number; asOf: number | undefined; failing: boolean }) {
  if (source === "planned") return <span className="status status--planned"><i aria-hidden />Scheduled, not live</span>;
  if (source === "none") return <span className="status status--planned"><i aria-hidden />No live data</span>;
  if (!asOf) return <span className="status status--old"><i aria-hidden />{failing ? <>Can't reach the {agency}<span>. Retrying</span></> : "Connecting"}</span>;
  const age = Math.max(0, Math.round(now - asOf));
  const ago = age < 90 ? `${age} s` : `${Math.floor(age / 60)} min`;
  return failing || age > slowest
    ? <span className="status status--old"><i aria-hidden />Interrupted<span>, last update {ago} ago</span></span>
    : source === "mixed" ? <span className="status"><i aria-hidden />Buses live, {ago} ago<span>, trains scheduled</span></span>
    : source === "mixed+" ? <span className="status"><i aria-hidden />Buses<span> and exo</span> live, {ago} ago<span>, others scheduled</span></span>
    : <span className="status"><i aria-hidden />Live, <span>updated </span>{ago} ago</span>;
}

/** The bar along the bottom, there in every view. */
export function Dock({ agency, source, now, asOf, failing, locate, follow, following, needle, faceNorth, onHelp, slowest, ref }: {
  agency: string;
  slowest?: number;
  source: Source;
  now: number;
  asOf: number | undefined;
  failing: boolean;
  locate: Locate;
  /** The location button. Resolves like `locate`. */
  follow: () => Promise<string | null>;
  following: Following;
  /** Turned by the map directly, many times a second. */
  needle: Ref<SVGSVGElement>;
  faceNorth: () => void;
  onHelp: () => void;
  ref: Ref<HTMLElement>;
}) {
  const [busy, setBusy] = useState<"near" | "me" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(id);
  }, [message]);

  const find = async (what: "near" | "me") => {
    if (busy) return;
    setBusy(what);
    setMessage(null);
    setMessage(await (what === "near" ? locate("nearest") : follow()));
    setBusy(null);
  };

  return (
    <footer className="dock" ref={ref}>
      <p className="dock-message" role="status">{message}</p>
      <button type="button" className="near" onClick={() => void find("near")} aria-busy={busy === "near"} aria-label="Nearest station">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M21.5 2.5 2.8 10.2c-.9.4-.8 1.6.1 1.9l7.3 1.7 1.7 7.3c.3.9 1.5 1 1.9.1z" /></svg>
        <span>Nearest<span className="wide"> station</span></span>
      </button>
      <button type="button" className={`icon${following === "off" ? "" : " icon--me"}`} onClick={() => void find("me")} aria-busy={busy === "me"} aria-pressed={following === "on"} aria-label="Follow my location" title={following === "on" ? "Stop following my location" : "Follow my location"}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="6.5" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
          <path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" />
        </svg>
      </button>
      <span className="time"><b>{clock.format(now * 1000)}</b> <span>{date.format(now * 1000)}</span></span>
      <Status agency={agency} source={source} now={now} asOf={asOf} failing={failing} slowest={slowest} />
      <button type="button" className="icon compass" onClick={faceNorth} aria-label="Turn the map to face north" title="Face north">
        <svg ref={needle} width="22" height="22" viewBox="0 0 24 24" aria-hidden>
          <path d="M12 2.5 16 12H8z" fill="#ff6a5f" />
          <path d="M12 21.5 8 12h8z" fill="currentColor" opacity="0.55" />
        </svg>
      </button>
      <button type="button" className="icon" onClick={onHelp} aria-label="How this map works" title="How this map works">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5.5M12 7.6v.1" />
        </svg>
      </button>
    </footer>
  );
}
