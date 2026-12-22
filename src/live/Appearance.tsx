import { useEffect, useState, type ReactNode } from "react";
import type { City } from "./cities";
import { isDay, nextTurn, sunAt, type Weather } from "./sky";
import type { Appearance, Looks } from "./theme";

const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });

const SUN = <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>;
const MOON = <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z" />;
const LOW = <path d="M12 3v3M4.6 8.6l1.8 1.8M19.4 8.6l-1.8 1.8M2 17h20M7 17a5 5 0 0 1 10 0M7 21h10" />;
const CLOUD = <path d="M7 19a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 19z" />;
const HIGH = <path d="M7 15a4 4 0 0 1-.5-7.97A5.6 5.6 0 0 1 17.3 8.5 3.3 3.3 0 0 1 17 15z" />;
const RAIN = <>{HIGH}<path d="M8 18.5 7 21M12.5 18.5l-1 2.5M17 18.5 16 21" /></>;
const SNOW = <>{HIGH}<path d="M8 19h.01M12 21h.01M16 19h.01" strokeWidth="2.6" /></>;
const FOG = <path d="M4 7h16M2 12h20M5 17h14" />;

function Icon({ children }: { children: ReactNode }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>;
}

function skyIcon(altitude: number, w: Weather | null): ReactNode {
  if (w?.snow) return SNOW;
  if (w?.rain) return RAIN;
  if (w?.fog) return FOG;
  if (w && w.cloud > 0.6) return CLOUD;
  return !isDay({ altitude, azimuth: 0 }) ? MOON : altitude < 5 ? LOW : SUN;
}

const NEXT: Record<Appearance, Appearance> = { light: "dark", dark: "live", live: "light" };
const NAME: Record<Appearance, string> = { light: "Light", dark: "Dark", live: "Live sky" };

/** The button in the top bar. Each press moves on: light, dark, live sky. A note says what you got, then goes. */
export function AppearanceButton({ city, now, looks: { appearance, choose, weather } }: { city: City; now: number; looks: Looks }) {
  const [pressed, setPressed] = useState(0);
  useEffect(() => {
    if (!pressed) return;
    const id = setTimeout(() => setPressed(0), 5000);
    return () => clearTimeout(id);
  }, [pressed]);

  const live = appearance === "live";
  const { altitude } = sunAt(now * 1000, city.centre);
  let detail = "";
  if (live && pressed) {
    const turn = nextTurn(now * 1000, city.centre);
    // −0 reads as a mistake.
    const sky = weather ? `${weather.name}, ${`${Math.round(weather.temperature) || 0}°C`.replace("-", "−")}` : `Sun over ${city.name}`;
    detail = `${sky} · ${turn.rises ? "Sunrise" : "Sunset"} ${clock.format(turn.ms)}`;
  }
  const label = `Appearance: ${NAME[appearance]}. Switch to ${NAME[NEXT[appearance]]}`;

  return (
    <div className="looks">
      <button type="button" className="theme" aria-label={label} title={label} onClick={() => { choose(NEXT[appearance]); setPressed(pressed + 1); }}>
        <Icon>{live ? skyIcon(altitude, weather) : appearance === "light" ? SUN : MOON}</Icon>
      </button>
      <p className="looks-note" role="status">{pressed > 0 && <><b>{NAME[appearance]}</b>{detail && <span>{detail}</span>}</>}</p>
    </div>
  );
}
