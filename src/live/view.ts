export type View =
  | { kind: "city" }
  | { kind: "route"; route: string; dir: number }
  | { kind: "stop"; stop: string }
  | { kind: "trip"; route: string; trip: string; stop: string | null };

/** Views live in the URL hash, so any of them can be shared or reloaded. */
export function parseView(hash: string): View {
  const [kind, a, b, c] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  if (kind === "route" && a) return { kind, route: a, dir: b === "1" ? 1 : 0 };
  if (kind === "stop" && a) return { kind, stop: a };
  if (kind === "trip" && a && b) return { kind, route: a, trip: b, stop: c || null };
  return { kind: "city" };
}

export function go(view: View): void {
  const parts = view.kind === "city" ? [] : view.kind === "route" ? ["route", view.route, view.dir] : view.kind === "stop" ? ["stop", view.stop] : ["trip", view.route, view.trip, view.stop ?? ""];
  location.hash = `/${parts.map((p) => encodeURIComponent(p)).join("/")}`;
}
