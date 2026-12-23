import { useEffect, useState } from "react";
import type { City } from "./cities";
import { conditionOf, type Weather } from "./sky";

/** Environment Canada observes once an hour, and sooner when the weather turns. */
const EVERY = 10 * 60_000;
const RETRY = 2 * 60_000;
/** An observation older than this may no longer be true, so only the time of day shows. */
const STALE = 3 * 3_600_000;
/** Its pages for each city. Their readings come from its main airport. */
const PAGE: Record<City["id"], string> = { toronto: "on-143", montreal: "qc-147", vancouver: "bc-74" };

interface Reading {
  city: City["id"];
  at: number;
  weather: Weather;
}

/** Kept between cities and choices, so switching back and forth asks for nothing new. */
const readings = new Map<City["id"], Reading>();

interface Report {
  properties?: { currentConditions?: { timestamp?: { en?: string }; temperature?: { value?: { en?: unknown } }; condition?: { en?: string } } };
}

/** Asked by the browser itself: it needs no key, says nothing about the rider, and works in previews too. */
async function read(city: City, signal: AbortSignal): Promise<Reading> {
  const res = await fetch(`https://api.weather.gc.ca/collections/citypageweather-realtime/items/${PAGE[city.id]}?f=json`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const now = ((await res.json()) as Report).properties?.currentConditions;
  const text = now?.condition?.en?.trim();
  const temperature = now?.temperature?.value?.en;
  const observed = Date.parse(now?.timestamp?.en ?? "");
  // The service leaves these out when a station doesn't report them.
  if (!text || typeof temperature !== "number" || !(Date.now() - observed < STALE)) throw new Error("no current conditions");
  return { city: city.id, at: Date.now(), weather: { ...conditionOf(text), temperature, observed } };
}

/** The weather over a city, asked for only while it is wanted and the page is on screen. */
export function useWeather(city: City, wanted: boolean): Weather | null {
  const [reading, setReading] = useState<Reading | null>(() => readings.get(city.id) ?? null);

  useEffect(() => {
    if (!wanted) return;
    const abort = new AbortController();
    let timer = 0;
    const next = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const known = readings.get(city.id);
      const age = known ? Date.now() - known.at : Infinity;
      setReading(known && Date.now() - known.weather.observed < STALE ? known : null);
      let wait = EVERY - age;
      if (wait <= 0) {
        try {
          const fresh = await read(city, abort.signal);
          readings.set(city.id, fresh);
          if (!abort.signal.aborted) setReading(fresh);
          wait = EVERY;
        } catch {
          // An extra: without it the page still follows the time of day.
          wait = RETRY;
        }
      }
      if (!abort.signal.aborted) timer = window.setTimeout(() => void next(), wait);
    };
    void next();
    const back = () => void next();
    document.addEventListener("visibilitychange", back);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [city, wanted]);

  // The last city's weather is never shown for the new one.
  return wanted && reading?.city === city.id ? reading.weather : null;
}
