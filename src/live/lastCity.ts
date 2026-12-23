import { CITIES, type City } from "./cities";

const KEY = "routely-city";

/** The city the rider last picked, on either page. Following a shared link doesn't count. */
export function lastCity(): City | null {
  try {
    return Object.values(CITIES).find((c) => c.id === localStorage.getItem(KEY)) ?? null;
  } catch {
    return null; /* private mode */
  }
}

export function rememberCity(id: City["id"]): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode: the next visit starts in the usual city */
  }
}
