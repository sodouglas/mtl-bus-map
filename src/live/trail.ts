/**
 * Where the rider has been: how each view looked when they left it, so going back shows it
 * exactly as it was. The browser's own Back button and the ones in the panel share it.
 * Back retraces one step at a time. Closing goes straight to the city panel they started from.
 */
import { lastCity } from "./lastCity";
import { go, hashOf, parseCity, parseView, stepsHome, type View } from "./view";

/** What a view looked like: the map's position, whether it was following, and the panel's scroll. */
export interface Look {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  padding: { top: number; bottom: number; left: number; right: number };
  camera: "watch" | "ride" | "me" | "free";
  followZoom: number;
  scroll: number;
}

/** Kept in the browser's history, so it survives a reload. `from` is null for the first view opened. */
interface Entry {
  id: string;
  hash: string;
  from: string | null;
  /** Steps back to the city panel this started from. Null when there is none, as on a shared link. */
  home: number | null;
}

const KEY = "routely-live-looks";
const KEEP = 60;
let count = 0;
let replacing = false;
/** When we last asked to go back. Until it happens, asking again would go too far, even off the page. */
let asked = -Infinity;

const looks = new Map<string, Look>(read());
// The bare address opens the city last picked. Before the first entry is noted, so that it is the way home.
const last = location.hash || (history.state as Entry | null)?.id ? null : lastCity();
if (last) history.replaceState(null, "", hashOf({ kind: "city" }, last));
let here: Entry = (history.state as Entry | null)?.id ? (history.state as Entry) : stamp(null, stepsHome(location.hash, location.hash, null));

function read(): [string, Look][] {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as [string, Look][];
  } catch {
    return [];
  }
}

function stamp(from: string | null, home: number | null): Entry {
  const entry = { id: `${Date.now()}-${count++}`, hash: location.hash, from, home };
  history.replaceState(entry, "");
  return entry;
}

/** Notes how the current view looks. Null forgets it, so coming back frames it afresh. */
export function remember(look: Look | null): void {
  looks.delete(here.id);
  if (look) looks.set(here.id, look);
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...looks].slice(-KEEP)));
  } catch {
    // Private windows can refuse storage. Going back still works until a reload.
  }
}

/** Call on every hash change, with how the view being left looked. */
export function moved(look: Look | null): void {
  remember(replacing ? null : look);
  const known = history.state as Entry | null;
  const city = parseView(location.hash).kind === "city";
  here = known?.id ? known
    : replacing ? stamp(here.from, city ? 0 : here.home)
    : stamp(here.hash, stepsHome(location.hash, here.hash, here.home ?? null));
  replacing = false;
  asked = -Infinity;
}

/** How this view looked last time, once. Null if the rider hasn't been here. */
export function recall(): Look | null {
  const look = looks.get(here.id) ?? null;
  looks.delete(here.id);
  return look;
}

/** The view that Back returns to, or null when this was the first one opened. */
export const cameFrom = (): string | null => here.from;

/** Changes the view without adding a step for Back to go through. */
export function swap(view: View): void {
  const before = location.hash;
  location.replace(hashOf(view, parseCity(before)));
  replacing = location.hash !== before;
}

/** Back to the last view, or to `parent` when the page was opened on this one. */
export function goBack(parent: View): void {
  if (here.from === null) swap(parent);
  else back(1);
}

/** Leaves everything opened since the city panel, for that panel as it was. False if already on the way. */
export function close(): boolean {
  if (here.home) return back(here.home);
  // Opened on a shared link: there is no city panel behind this. Back can still undo it.
  go({ kind: "city" });
  return true;
}

function back(steps: number): boolean {
  if (performance.now() - asked < 1000) return false;
  asked = performance.now();
  history.go(-steps);
  return true;
}
