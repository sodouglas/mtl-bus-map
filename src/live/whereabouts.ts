/** The rider's own location, kept up to date while they move. Both pages use it. */

export const CANT_LOCATE = "This browser can't share your location.";
export const problemOf = (e: GeolocationPositionError): string =>
  e.code === e.PERMISSION_DENIED ? "Location is blocked for this site. Allow it in your browser's settings." : "Couldn't find your location. Try again.";

/** What the location button is doing. "away" means the dot still moves, but the rider moved the map off it. */
export type Following = "off" | "on" | "away";

/** Metres. A fix worse than this says little about where a moving rider is, so the last good one stays. */
const VAGUE = 500;

/**
 * Reports every new location until the returned function is called. `lost` is called at most once, and ends it:
 * when there was never a location, or sharing was switched off. A gap later on, as in a tunnel, only means waiting.
 * It rests while the page is hidden, to spare the battery.
 */
export function keepLocating(found: (coords: GeolocationCoordinates) => void, lost: (message: string) => void): () => void {
  let id: number | null = null;
  let had = false;
  const rest = () => {
    if (id !== null) navigator.geolocation.clearWatch(id);
    id = null;
  };
  const start = () => {
    id ??= navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (had && coords.accuracy > VAGUE) return;
        had = true;
        found(coords);
      },
      (e) => {
        if (had && e.code !== e.PERMISSION_DENIED) return;
        stop();
        lost(problemOf(e));
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 1000 },
    );
  };
  const change = () => {
    if (!document.hidden) start();
    else if (had) rest();
  };
  const stop = () => {
    rest();
    document.removeEventListener("visibilitychange", change);
  };
  document.addEventListener("visibilitychange", change);
  start();
  return stop;
}
