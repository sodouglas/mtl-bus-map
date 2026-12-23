import { CITIES, type City } from "./cities";

export type View =
  | { kind: "city" }
  | { kind: "route"; route: string; dir: number }
  | { kind: "stop"; stop: string }
  | { kind: "trip"; route: string; trip: string; stop: string | null };

/** Links start with the city, such as #/montreal/. Those without one are Toronto's, so older links keep working. */
const CITY = new RegExp(`^#/?(${Object.keys(CITIES).filter((id) => id !== "toronto").join("|")})(/|$)`);

export const parseCity = (hash: string): City => CITIES[(CITY.exec(hash)?.[1] ?? "toronto") as City["id"]];

/** Views live in the URL hash, so any of them can be shared or reloaded. */
export function parseView(hash: string): View {
  const [kind, a, b, c] = hash.replace(CITY, "").replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  if (kind === "route" && a) return { kind, route: a, dir: b === "1" ? 1 : 0 };
  if (kind === "stop" && a) return { kind, stop: a };
  if (kind === "trip" && a && b) return { kind, route: a, trip: b, stop: c || null };
  return { kind: "city" };
}

export function hashOf(view: View, city: City): string {
  const parts = view.kind === "city" ? [] : view.kind === "route" ? ["route", view.route, view.dir] : view.kind === "stop" ? ["stop", view.stop] : ["trip", view.route, view.trip, view.stop ?? ""];
  return `#/${(city.id === "toronto" ? parts : [city.id, ...parts]).map((p) => encodeURIComponent(p)).join("/")}`;
}

/** How many steps back the city panel is, for a view just opened from another. Null if it isn't behind. */
export function stepsHome(hash: string, from: string, fromHome: number | null): number | null {
  if (parseView(hash).kind === "city") return 0;
  return fromHome === null || parseCity(hash) !== parseCity(from) ? null : fromHome + 1;
}

export function go(view: View, city: City = parseCity(location.hash)): void {
  location.hash = hashOf(view, city);
}
