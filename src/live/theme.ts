import { useCallback, useEffect, useMemo, useState } from "react";
import type { City } from "./cities";
import { groundOf } from "./mapStyle";
import { skyOf, sunAt, type Sky, type Weather } from "./sky";
import { useWeather } from "./weather";

export type Theme = "light" | "dark";
/** "live" follows the sun and the weather over the city on screen. */
export type Appearance = Theme | "live";

/** index.html reads this too, to set the first theme before anything is painted. */
const KEY = "routely-theme";
const light = matchMedia("(prefers-color-scheme: light)");
const device = (): Theme => (light.matches ? "light" : "dark");

function saved(): Appearance | null {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" || t === "live" ? t : null;
  } catch {
    return null; /* private mode */
  }
}

export interface Looks {
  theme: Theme;
  appearance: Appearance;
  choose: (a: Appearance) => void;
  /** Set only while the appearance is live. */
  sky: Sky | null;
  weather: Weather | null;
}

/** Follows the device until the rider chooses. Choosing what the device uses follows it again. */
export function useLooks(city: City): Looks {
  const [appearance, setAppearance] = useState<Appearance>(() => saved() ?? device());
  const live = appearance === "live";
  const weather = useWeather(city, live);
  // The sun moves a degree in four minutes.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    if (!live) return;
    const tick = () => setMinute(Math.floor(Date.now() / 60_000));
    tick();
    const id = setInterval(tick, 20_000);
    return () => clearInterval(id);
  }, [live]);
  const sky = useMemo(() => (live ? skyOf(sunAt(minute * 60_000, city.centre), weather) : null), [live, minute, city, weather]);
  const theme = sky?.theme ?? (appearance === "light" ? "light" : "dark");

  useEffect(() => {
    const change = () => setAppearance(saved() ?? device());
    light.addEventListener("change", change);
    return () => light.removeEventListener("change", change);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#ffffff" : "#1c1c1c");
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-sky", !!sky);
    if (sky) root.style.setProperty("--sky", groundOf(sky));
    else root.style.removeProperty("--sky");
  }, [sky]);

  const choose = useCallback((next: Appearance) => {
    try {
      if (next === device()) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      /* private mode: it lasts until the page closes */
    }
    setAppearance(next);
  }, []);

  return { theme, appearance, choose, sky, weather };
}
