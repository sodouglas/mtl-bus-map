import { useEffect, useRef, useState, type ReactNode } from "react";
import type { City } from "./cities";
import { conditionOf, isDay, nextTurn, sunAt, type Condition } from "./sky";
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

function skyIcon(altitude: number, cloud: number, c: Condition | null): ReactNode {
  if (c?.snow) return SNOW;
  if (c?.rain) return RAIN;
  if (c?.fog) return FOG;
  if (cloud > 0.6) return CLOUD;
  return !isDay({ altitude, azimuth: 0 }) ? MOON : altitude < 5 ? LOW : SUN;
}

/** The button in the top bar, and its choice of live, light or dark. */
export function AppearanceMenu({ city, now, looks: { appearance, choose, weather } }: { city: City; now: number; looks: Looks }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    // Before the page's own Escape, which would close the view behind.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    addEventListener("pointerdown", away, true);
    addEventListener("focusin", away);
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("focusin", away);
      removeEventListener("keydown", key, true);
    };
  }, [open]);

  const live = appearance === "live";
  const { altitude } = sunAt(now * 1000, city.centre);
  const condition = weather && conditionOf(weather);
  const icon = skyIcon(altitude, weather?.cloud ?? 0, condition);
  const turn = open && live ? nextTurn(now * 1000, city.centre) : null;
  // −0 reads as a mistake.
  const degrees = weather && `${Math.round(weather.temperature) || 0}°C`.replace("-", "−");

  const option = (value: Appearance, name: string, picture: ReactNode, detail?: ReactNode) => (
    <button type="button" className="row" aria-pressed={appearance === value} onClick={() => choose(value)}>
      <Icon>{picture}</Icon>
      <span className="row-main">{name}{detail && <small>{detail}</small>}</span>
      {appearance === value && <Icon><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>}
    </button>
  );

  return (
    <div className="looks" ref={box}>
      <button type="button" className="theme" ref={button} aria-expanded={open} aria-label="Appearance" title="Appearance" onClick={() => setOpen(!open)}>
        <Icon>{live ? icon : appearance === "light" ? SUN : MOON}</Icon>
      </button>
      {open && (
        <div className="looks-menu" role="group" aria-label="Appearance">
          {option("live", "Live sky", live ? icon : LOW, turn
            ? <>{condition && `${condition.name}, ${degrees} · `}{turn.rises ? "Sunrise" : "Sunset"} {clock.format(turn.ms)}</>
            : `Follows the sun and weather in ${city.name}`)}
          {option("light", "Light", SUN)}
          {option("dark", "Dark", MOON)}
          {live && <p>{weather ? <>Weather from <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a></> : "No weather right now, so only the time of day shows."}</p>}
        </div>
      )}
    </div>
  );
}
