import { useEffect, useState } from "react";
import type { City } from "./cities";
import type { Weather } from "./sky";

/** Open-Meteo's current conditions change every 15 minutes. Free without a key for sites with no ads or subscriptions; its licence asks for a credit. */
const EVERY = 15 * 60_000;
const RETRY = 2 * 60_000;
/** Older than this, it may no longer be true, so only the time of day shows. */
const STALE = 60 * 60_000;

interface Reading {
  city: City["id"];
  at: number;
  weather: Weather;
}

/** Kept between cities and choices, so switching back and forth asks for nothing new. */
const readings = new Map<City["id"], Reading>();

async function read(city: City, signal: AbortSignal): Promise<Reading> {
  const [lon, lat] = city.centre;
  // The city's centre, never the rider's own position. Each browser asks for itself: the free
  // allowance counts per address, and a Worker's address is shared with strangers.
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,cloud_cover`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { current: c } = (await res.json()) as { current?: { temperature_2m?: unknown; weather_code?: unknown; cloud_cover?: unknown } };
  if (typeof c?.temperature_2m !== "number" || typeof c.weather_code !== "number" || typeof c.cloud_cover !== "number") throw new Error("unexpected weather");
  return { city: city.id, at: Date.now(), weather: { code: c.weather_code, cloud: c.cloud_cover / 100, temperature: c.temperature_2m } };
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
      setReading(known && age < STALE ? known : null);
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
