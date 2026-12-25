/** Owns the map: camera, lines, stops, labels, and feeding the 3D layer every frame. */
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { Mode, NetworkRoute, ShapePoint, VehicleRow } from "../../shared/liveTypes";
import { mapLight, mapStyle } from "./mapStyle";
import type { Arrivals } from "./arrivals";
import { hull, shadowOf, type Sky } from "./sky";
import type { Theme } from "./theme";
import { badgeStrip, ink, mix, numbersReady, pill } from "./badges";
import { along, apart, between, distanceAt, lagLeft, MAX_OFF_ROUTE, metres, snap, timeAt, towards, type Bound, type Gap, type Live, statusOf } from "./motion";
import { NEAR, isLocal, nearness } from "./nearness";
import { asSigned, cornerKey, cornerOf, headed, lettered, repeats, withoutWay, type Place } from "./stations";
import { isNight, trainOf, type City } from "./cities";
import { formatDistance, hasSchedule, MODE_COLOR, STATUS_COLOR } from "./facts";
import type { Look } from "./trail";
import { pieceAt } from "./models";
import { SIZE, VehicleLayer, metresPerPixel, type Bullet, type Car, type Glow } from "./vehicles3d";

maplibregl.setWorkerUrl(workerUrl);

export interface Focus {
  route: NetworkRoute;
  lives: Live[];
  gaps: Gap[];
  /** Set when following one vehicle to a stop. */
  trip: Live | null;
  /** Metres along the trip's shape to the rider's stop. */
  stopAt: number | null;
  stop: Place | null;
}

export type Pick = { trip: string; route: string } | { stop: string };
/** What keeps the map moving: a vehicle on its way to a stop, a vehicle, the rider, or nothing. */
export type Camera = "watch" | "ride" | "me" | "free";

interface Mover {
  route: string;
  trip: string;
  mode: Mode;
  color: string;
  from: [number, number];
  to: [number, number];
  t0: number;
  bearing: number;
  /** Where it stood when its route was closed. It waits there for the next report, or it would jump back to the last one. */
  held?: [number, number];
  /** Its bearing is only a guess from how it moved, because the agency sends none. */
  guessed?: boolean;
}

interface Seen {
  route: string;
  trip: string;
  lon: number;
  lat: number;
  /** Points along the vehicle, front to back, so that any part of it can be pressed. */
  body: [number, number][];
  /** Metres from that line to the vehicle's side. */
  half: number;
  /** Its number, when it shows one: how high above the ground it floats, and its size in pixels. */
  badge: { height: number; size: number } | null;
  live?: Live;
}

/** Smallest drawn size in pixels, [whole length, width]. Real ones would vanish at city scale. */
const LEAST: Record<Mode, [number, number]> = { subway: [34, 7], streetcar: [22, 6.5], bus: [14, 5.5] };
/** Vehicles turn from their colour to their real paint between these multiples of their least width. */
const REAL = [1.4, 1.9];
const GLIDE = 30;
/** Metres of straight line behind a vehicle that is off its route: more than its length, however far out the map is. */
const STRAIGHT = 5000;
/** How a city looks from above: tilted a little, turned to line up with its streets. */
const CITY_ANGLE = { pitch: 35, bearing: -17 };
/** Following: close enough to see a whole train, from behind and to one side. */
const FOLLOW = { zoom: 16.7, pitch: 60, side: -32, fly: 2400 };
/** From here in, a station's own street stops are far enough apart to name one by one. */
const APART = 17.4;
/** The licence of the weather that Live sky shows asks for this. */
const WEATHER_CREDIT = 'Weather: <a href="https://eccc-msc.github.io/open-data/licence/readme_en/" target="_blank" rel="noreferrer">Environment and Climate Change Canada</a>';
/** Longest building shadow, in metres. At sunset they would run on for kilometres. */
const SHADOW = 110;
/** And no more than this many times the building's height, so that low streets keep some light. */
const STRETCH = 4;
/** Shortest and longest wait between frames while the camera rests, in milliseconds. Each frame redraws the whole map, which is most of what the page costs a phone's battery. */
const TICK = 80;
const SLOWEST = 240;
/** Pixels. A finger that moves the map further than this wants to look elsewhere. Less is the start or end of a pinch. */
const LET_GO = 24;
/** Metres the map goes on, while it follows the rider, before the page is told of a new middle. */
const NEWS = 300;
/** Metres per second. */
const TOP_SPEED = 20;
const unix = () => Date.now() / 1000;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const lines = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const point = (coordinates: [number, number], properties: GeoJSON.GeoJsonProperties): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates } });
const line = (coordinates: number[][], properties: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates } });

/** Where a card's middle sits, in pixels from its stop. */
/** Which way the card lies from its stop: right is 1, down is 1. */
type Side = [x: number, y: number];
const SIDES: Side[] = [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1]];
/**
 * Pointing at a vehicle: seconds the pointer must rest before its route lights up, and how long that
 * takes. Pointers often brush the wrong vehicle, so passing over one only shows its label.
 */
const DWELL = 0.3;
/** Moving less than this many pixels still counts as resting. */
const REST = 5;
const LIGHTING = 0.3;
/** How far other vehicles fade while a route is lit, and how much of the ground's colour covers the streets and other lines. */
const FADED = 0.4;
const VEIL = 0.3;
/** Seconds before a stop's times are read again, and how long its card waits for them before appearing without. */
const REREAD = 30;
const PATIENCE = 0.6;

/** Our own layers' colours. Rapid transit runs on a dark track bed in both, so its trains carry the colour. */
const LAYERS: Record<Theme, { bed: string; fade: string; name: string; halo: string; pin: string; onPin: string }> = {
  dark: { bed: "#101010", fade: "#3c3c3c", name: "#ffffff", halo: "#1c1c1c", pin: "#ffffff", onPin: "#171717" },
  light: { bed: "#404040", fade: "#c4c4c4", name: "#171717", halo: "#ffffff", pin: "#171717", onPin: "#ffffff" },
};

interface Drawn {
  cars: Car[];
  glows: Glow[];
  bullets: Bullet[];
  /** The number of the vehicle under the pointer. */
  raised: Bullet[];
}

type MapLook = Omit<Look, "scroll" | "camera" | "followZoom">;

/** Shown with the map credits. The creator goes by this handle in public. */
const INSPIRED_BY = 'Inspired by <a href="https://subwaze.io/" target="_blank" rel="noopener">Subwaze</a> by <a href="https://x.com/gritty_grossman" target="_blank" rel="noopener">@gritty_grossman</a>';

export class Scene {
  onPick: (p: Pick) => void = () => undefined;
  onCamera: (c: Camera) => void = () => undefined;
  /** The compass: called with the map's bearing whenever it turns. */
  onTurn: (bearing: number) => void = () => undefined;
  /** Called with the kinds of vehicle that the map is close enough to show, when that changes. */
  onNear: (modes: Mode[]) => void = () => undefined;
  /** Called when the map comes to rest: the middle of its clear part once it shows a few streets, or null while it shows the city. */
  onHere: (at: [number, number] | null) => void = () => undefined;
  /** Looks up what is coming to a stop. */
  arrivals: (p: Place) => Promise<Arrivals[]> = () => Promise.resolve([]);
  /** Looks up the paths that a route's running trips take. */
  paths: (route: string, trips: string[]) => Promise<ShapePoint[][]> = () => Promise.resolve([]);
  /** Looks up what a route's trips have on their signs. */
  heads: (route: string) => Promise<(trip: string) => Bound | undefined> = () => Promise.resolve(() => undefined);
  /** Finds the panels lying over the map, so what matters is framed in the part left clear. */
  covers: () => { panel: DOMRect; bar: DOMRect; top: DOMRect } | null = () => null;

  private readonly map: maplibregl.Map;
  private readonly layer: VehicleLayer;
  private readonly city: City;
  private theme: Theme;
  private sky: Sky | null;
  private ready = false;
  private gone = false;
  private queue: (() => void)[] = [];
  private movers = new Map<string, Mover>();
  /** What each trip's sign says, by route. Null while it loads. */
  private readonly known = new Map<string, ((trip: string) => Bound | undefined) | null>();
  private trains: { route: string; live: Live; color: string }[] = [];
  /** The one kind of vehicle to show while no route is open, or null for all. */
  private only: Mode | null = null;
  /** While a stop is open: the routes that serve it. Other buses and streetcars step aside. */
  private serving: Set<string> | null = null;
  private inView = "";
  private focus: Focus | null = null;
  private camera: Camera = "free";
  private shown = new Map<string, number>();
  /** How far each vehicle was drawn from where it should be when its route was opened, in metres, and when that was. */
  private lags = new Map<string, { metres: number; since: number }>();
  private seen: Seen[] = [];
  private routes = new Map<string, NetworkRoute>();
  private places = new Map<string, Place>();
  private pinned: Place | null = null;
  private focusStations: string[] | null = null;
  private hoverAt: maplibregl.Point | null = null;
  private lastFrame = 0;
  private lastFrame3d = 0;
  /** When the last frame was drawn, by `performance.now()`. */
  private drawnAt = 0;
  private reframeAt = 0;
  /** The moving camera's own position, eased towards the vehicle. Null until it has flown there. */
  private chase: { lon: number; lat: number; bearing: number; zoom: number; padding: { top: number; bottom: number; left: number; right: number } } | null = null;
  private landsAt: number | null = null;
  private followZoom = FOLLOW.zoom;
  /** While the page itself is moving a free camera: how the map will look when it gets there. */
  private gliding: { to: MapLook } | null = null;
  private readonly tag: maplibregl.Marker;
  private readonly hover: maplibregl.Marker;
  private readonly card: maplibregl.Marker;
  private readonly me: maplibregl.Marker;
  /** The rider's dot glides from one GPS fix to the next, `span` seconds long. */
  private rider: { from: [number, number]; to: [number, number]; t0: number; span: number } | null = null;
  /** The middle of the map that the page was last told of. */
  private told: [number, number] | null = null;
  private keptUpAt = 0;
  /** The stop under the pointer, and what is coming to it. */
  private over: { place: Place; since: number; asked: number; coming: Arrivals[] | null; side: Side | null } | null = null;
  /** What was last read for each stop, so pointing at it again soon has an answer at once. */
  private readonly read = new Map<string, { at: number; coming: Arrivals[] }>();
  private timer = 0;
  /** The vehicle under the pointer, and where and since when the pointer has rested on it. */
  private aim: { trip: string; route: string; at: maplibregl.Point; since: number } | null = null;
  /** The route lit up because the pointer is on one of its vehicles, and how far that has got (0 to 1). */
  private lit: string | null = null;
  private light = 0;
  /** The route the map's own layers show as lit. */
  private litShown: string | null = null;

  constructor(container: HTMLElement, city: City, theme: Theme, sky: Sky | null) {
    this.city = city;
    this.theme = theme;
    this.sky = sky;
    this.layer = new VehicleLayer(city.centre, city.numbers);
    this.layer.setSky(sky);
    this.map = new maplibregl.Map({
      // Windows and doors are a pixel or two wide: ordinary screens need the smoothing, sharp ones don't.
      canvasContextAttributes: { antialias: devicePixelRatio < 2 },
      container,
      style: mapStyle(theme, sky),
      center: (container.clientWidth < 768 && city.phoneCentre) || city.centre,
      zoom: city.zoom[container.clientWidth < 768 ? 1 : 0],
      ...CITY_ANGLE,
      maxPitch: 72,
      minZoom: 9.5,
      attributionControl: false,
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: [city.credit, INSPIRED_BY, WEATHER_CREDIT] }), "bottom-right");
    // Credits stay folded into their "i" until pressed; the intro names OpenStreetMap, which its rules ask for. MapLibre opens them only while adding "maplibregl-compact" itself.
    const credit = container.querySelector(".maplibregl-ctrl-attrib");
    credit?.classList.add("maplibregl-compact");
    credit?.classList.remove("maplibregl-compact-show");
    credit?.removeAttribute("open");
    this.map.on("zoom", () => this.tellNear());
    this.map.on("moveend", () => {
      if (this.camera !== "free" && this.camera !== "me") return;
      const { lng, lat } = this.map.unproject(this.clearMiddle());
      const at: [number, number] | null = isLocal(this.map.getZoom()) ? [lng, lat] : null;
      // Following the rider ends a small move many times a second.
      if (this.camera === "me" && (at && this.told ? metres(...at, ...this.told) < NEWS : at === this.told)) return;
      this.told = at;
      this.onHere(at);
    });
    this.map.on("rotate", () => this.onTurn(this.map.getBearing()));

    const el = (cls: string) => Object.assign(document.createElement("div"), { className: cls });
    this.tag = new maplibregl.Marker({ element: el("tag"), anchor: "bottom", offset: [0, -40] });
    this.card = new maplibregl.Marker({ element: el("tag card"), anchor: "center" });
    this.hover = new maplibregl.Marker({ element: el("tag tag--hover"), anchor: "bottom", offset: [0, -16] });
    this.me = new maplibregl.Marker({ element: el("me") });

    this.layer.onFrame = () => this.frame();
    this.layer.clear = () => {
      const { clientWidth: right, clientHeight } = this.map.getContainer();
      const over = this.covers();
      if (!over) return { left: 0, top: 0, right, bottom: clientHeight };
      return right < 768 ? { left: 0, top: over.top.bottom, right, bottom: over.bar.top } : { left: over.panel.right, top: 0, right, bottom: clientHeight };
    };
    this.map.on("moveend", () => this.castShadows());
    this.map.on("idle", () => this.castShadows());
    this.map.on("style.load", () => void numbersReady(city.numbers).then(() => !this.gone && this.setup()));
    this.map.on("click", (e) => this.click(e.point));
    this.map.on("wheel", (e) => {
      // Zooming in on the train you follow shouldn't lose it.
      if (this.camera !== "ride") return;
      e.preventDefault();
      this.followZoom = Math.max(13.5, Math.min(18.5, this.followZoom - e.originalEvent.deltaY / 400));
    });
    for (const ev of ["dragstart", "zoomstart", "rotatestart", "pitchstart"] as const) {
      this.map.on(ev, (e) => {
        if ((e as { originalEvent?: unknown }).originalEvent && this.camera !== "free" && this.camera !== "me") this.setCamera("free");
      });
    }
    // Zooming and turning keep following the rider. Only dragging the map away from them stops it, and a pinch isn't that.
    let grip: { x: number; y: number } | null = null;
    this.map.on("dragstart", () => (grip = null));
    this.map.on("drag", ({ originalEvent: e }: { originalEvent?: MouseEvent | TouchEvent }) => {
      if (this.camera !== "me" || !e) return;
      const at = "touches" in e ? (e.touches.length === 1 ? e.touches[0] : null) : e;
      if (!at) return void (grip = null);
      grip ??= { x: at.clientX, y: at.clientY };
      if (Math.hypot(at.clientX - grip.x, at.clientY - grip.y) > LET_GO) this.setCamera("free");
    });
    this.map.on("movestart", ({ originalEvent: e }: { originalEvent?: unknown }) => {
      if (this.camera === "me" && e instanceof KeyboardEvent && e.key.startsWith("Arrow") && !e.shiftKey) this.setCamera("free");
    });
    if (matchMedia("(hover: hover)").matches) {
      this.map.on("mousemove", (e) => (this.hoverAt = e.point));
      this.map.on("mouseout", () => (this.hoverAt = null));
    }
    // City movement is slow, so it needs far fewer frames than following a vehicle. Half a tick of slack, because a frame comes a little after the tick that asked for it.
    this.timer = window.setInterval(() => {
      if (!document.hidden && (this.camera === "free" || this.camera === "me") && performance.now() - this.drawnAt >= this.pace() - TICK / 2) this.map.triggerRepaint();
    }, TICK);
  }

  /** Milliseconds between frames while the camera rests: vehicles move at most a third of a pixel in each, unless something needs quicker answers. */
  private pace(): number {
    if (this.hoverAt || this.layer.trail || this.walking()) return TICK;
    return Math.max(TICK, Math.min(SLOWEST, (1000 * metresPerPixel(this.map)) / 3 / TOP_SPEED));
  }

  destroy(): void {
    this.gone = true;
    clearInterval(this.timer);
    this.map.remove();
  }

  private setup(): void {
    const empty = lines([]);
    for (const id of ["network", "focus", "gaps", "stops", "focus-stops", "stations", "station-names", "pin", "lit", "catch-stops", "shadows"]) this.map.addSource(id, { type: "geojson", data: empty, promoteId: "id" });
    const wide = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 10, a, 17, b] as never;
    const round = { "line-cap": "round", "line-join": "round" } as const;
    const look = LAYERS[this.theme];
    // Flat boxes, not a fill: where two shadows meet they must not add up.
    this.map.addLayer({ id: "shadows", type: "fill-extrusion", source: "shadows", minzoom: 14.5, paint: { "fill-extrusion-color": "#4a4ea0", "fill-extrusion-height": 0.1, "fill-extrusion-vertical-gradient": false, "fill-extrusion-opacity": 0 } }, "buildings");
    this.map.addLayer({ id: "network", type: "line", source: "network", filter: ["!=", ["get", "mode"], "subway"], layout: round, paint: { "line-color": ["get", "color"], "line-width": ["match", ["get", "mode"], "streetcar", 1.8, 0.8], "line-opacity": this.networkOpacity() } }, "buildings");
    for (const from of ["network", "focus"]) {
      const only = from === "network" ? { filter: ["==", ["get", "mode"], "subway"] as never } : {};
      this.map.addLayer({ id: `${from}-bed`, type: "line", source: from, ...only, layout: round, paint: { "line-color": look.bed, "line-width": wide(6, 20) } }, "buildings");
      this.map.addLayer({ id: `${from}-core`, type: "line", source: from, ...only, layout: round, paint: { "line-color": ["get", "color"], "line-width": wide(1.6, 4), "line-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0.6, 14, 0.9] } }, "buildings");
    }
    this.map.addLayer({ id: "gaps", type: "line", source: "gaps", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["match", ["get", "kind"], "long", "#dd6b10", "#8a3ffc"], "line-width": wide(6, 16), "line-opacity": 0.75 } }, "buildings");
    // Pointing at a vehicle: a veil over every street and line, then its own route on top. Opacity fades by itself.
    this.map.addLayer({ id: "veil", type: "background", paint: { "background-color": "#000000", "background-opacity": 0, "background-opacity-transition": { duration: LIGHTING * 1000 } } }, "buildings");
    this.map.addLayer({ id: "lit", type: "line", source: "lit", layout: round, paint: { "line-color": ["get", "color"], "line-width": wide(2, 6), "line-opacity": 0, "line-opacity-transition": { duration: LIGHTING * 1000 } } }, "buildings");
    this.map.addLayer(this.layer);
    const dot = (id: string, source: string, minzoom: number) =>
      this.map.addLayer({ id, type: "circle", source, minzoom, paint: { "circle-radius": wide(2, 6), "circle-color": "#ffffff", "circle-stroke-color": "#262626", "circle-stroke-width": 1.5 } }, "vehicles-3d");
    dot("live-stops", "stops", 15);
    dot("focus-stops", "focus-stops", 11.5);
    dot("catch-stops", "catch-stops", 13);
    this.map.addLayer({ id: "stations", type: "circle", source: "stations", paint: { "circle-radius": wide(2.5, 8), "circle-color": "#ffffff", "circle-stroke-color": "#262626", "circle-stroke-width": wide(1.2, 2.5) } }, "vehicles-3d");

    // Pointing at a stop swaps its label for a card. Fading keeps its place, so nothing else moves.
    const gone = ["case", ["boolean", ["feature-state", "gone"], false], 0, 1] as never;
    const lettering = { "text-opacity": gone, "icon-opacity": gone, "text-color": look.name, "text-halo-color": look.halo, "text-halo-width": 1.3 };
    const beside = { "text-variable-anchor": ["left", "right", "top", "bottom"] as never, "text-radial-offset": 0.8, "text-justify": "auto" as const, "text-max-width": 11 };
    const stopName = (id: string, source: string, minzoom: number) =>
      this.map.addLayer({ id, type: "symbol", source, minzoom, layout: { ...beside, "text-field": ["get", "label"], "text-font": ["Geist Regular"], "text-size": 11.5 }, paint: lettering });
    stopName("live-stop-names", "stops", 16);
    stopName("focus-stop-names", "focus-stops", 13);
    stopName("catch-stop-names", "catch-stops", 13);
    this.map.setLayoutProperty("catch-stop-names", "text-font", ["Geist SemiBold"]);
    // Only where lines meet. Elsewhere the station sits on its line's colour, and its number would look like one more train.
    const plate = (...rest: unknown[]) => ["case", [">", ["get", "lines"], 1], ["format", ["get", "name"], {}, "\n", {}, ["image", ["get", "badges"]], {}, ...rest], ["format", ["get", "name"], {}, ...rest]];
    this.map.addLayer({
      id: "station-names", type: "symbol", source: "station-names", minzoom: 10,
      layout: {
        ...beside,
        // Zoomed in, a station also lists what stops outside it, until those stops have room for their own names.
        "text-field": ["step", ["zoom"], plate(), 15, ["case", ["==", ["get", "outside"], ""], plate(), plate("\n", {}, ["get", "outside"], { "font-scale": 0.8, "text-font": ["literal", ["Geist Regular"]] })], APART, plate()] as never,
        "text-font": ["Geist SemiBold"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 11, 11, 15, 14],
        "text-line-height": 1.35,
        // Interchanges matter most when there isn't room for every name.
        "symbol-sort-key": ["-", 0, ["get", "lines"]],
      },
      paint: lettering,
    });
    // Drawn last, so it is placed first and every other label makes room for it.
    for (const t of ["dark", "light"] as const) this.map.addImage(`pill-${t}`, ...pill(LAYERS[t].pin));
    this.map.addLayer({ id: "pin-dot", type: "circle", source: "pin", paint: { "circle-radius": wide(4, 8), "circle-color": "#262626", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } }, "vehicles-3d");
    this.map.addLayer({
      id: "pin", type: "symbol", source: "pin",
      layout: {
        "text-field": ["get", "name"], "text-font": ["Geist SemiBold"], "text-size": 13, "text-max-width": 18, "text-anchor": "bottom", "text-offset": [0, -1.5],
        "icon-image": `pill-${this.theme}`, "icon-text-fit": "both", "text-allow-overlap": true, "icon-allow-overlap": true,
      },
      paint: { "text-color": look.onPin },
    });
    this.ready = true;
    this.queue.forEach((f) => f());
    this.queue = [];
  }

  /** Recolours the map where it stands, so the view and everything on it stay put. */
  setTheme(theme: Theme, sky: Sky | null): void {
    this.whenReady(() => {
      if (theme === this.theme && sky === this.sky) return;
      const same = theme === this.theme;
      this.theme = theme;
      this.sky = sky;
      this.layer.setSky(sky);
      this.map.setLight(mapLight(sky));
      for (const { id, paint } of mapStyle(theme, sky).layers) {
        for (const [name, value] of Object.entries(paint ?? {})) if (name.endsWith("-color")) this.map.setPaintProperty(id, name as never, value as never);
      }
      this.castShadows();
      if (same) return;
      const look = LAYERS[theme];
      for (const id of ["network-bed", "focus-bed"]) this.map.setPaintProperty(id, "line-color", look.bed);
      for (const id of ["live-stop-names", "focus-stop-names", "catch-stop-names", "station-names"]) {
        this.map.setPaintProperty(id, "text-color", look.name);
        this.map.setPaintProperty(id, "text-halo-color", look.halo);
      }
      this.map.setLayoutProperty("pin", "icon-image", `pill-${theme}`);
      this.map.setPaintProperty("pin", "text-color", look.onPin);
    });
  }

  /** What the shadows on the map were drawn for, so they are only redrawn when the view or the sun has moved. */
  private castFor = "";
  private castAt = 0;

  /** Every building in view throws its shadow away from the real sun, as long as the sun is low. */
  private castShadows(): void {
    if (!this.ready || this.gone) return;
    // While the map follows the rider, it comes to rest many times a second.
    if (this.camera === "me" && this.castFor && performance.now() - this.castAt < 1500) return;
    this.castAt = performance.now();
    const cast = this.map.getZoom() >= 14.5 ? (this.sky?.cast ?? 0) : 0;
    const buildings = cast ? this.map.queryRenderedFeatures({ layers: ["buildings"] }) : [];
    const { lng, lat } = this.map.getCenter();
    const key = cast ? [lng.toFixed(5), lat.toFixed(5), this.map.getZoom().toFixed(2), this.map.getBearing().toFixed(0), this.sky!.sun.altitude.toFixed(1), buildings.length].join() : "";
    if (key === this.castFor) return;
    this.castFor = key;
    this.map.setPaintProperty("shadows", "fill-extrusion-opacity", 0.3 * cast);
    const [east, north] = cast ? shadowOf(this.sky!.sun) : [0, 0];
    const metre = 1 / 111_320;
    const across = metre / Math.cos((lat * Math.PI) / 180);
    const shapes = buildings.flatMap(({ geometry: g, properties }) => {
      const tall = Number(properties.render_height ?? 6);
      const long = Math.hypot(east, north);
      const k = Math.min(tall * long, tall * STRETCH, SHADOW) / long;
      const rings = g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map((p) => p[0]) : [];
      return rings.map((ring) => hull([...ring, ...ring.map(([x, y]) => [x + east * k * across, y + north * k * metre])]));
    });
    this.source("shadows").setData(lines(shapes.map((ring) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }))));
  }

  private whenReady(f: () => void): void {
    if (this.ready) f();
    else this.queue.push(f);
  }

  private source = (id: string) => this.map.getSource(id) as maplibregl.GeoJSONSource;

  setNetwork(routes: NetworkRoute[]): void {
    const order: Mode[] = ["bus", "streetcar", "subway"];
    const sorted = [...routes].sort((a, b) => order.indexOf(a.mode) - order.indexOf(b.mode));
    this.routes = new Map(routes.map((r) => [r.id, r]));
    this.whenReady(() =>
      this.source("network").setData(
        // Night routes duplicate day ones, so the city view leaves them out.
        lines(sorted.filter((r) => !isNight(this.city, r.short)).flatMap((r) => r.lines.map((l) => line(l, { color: r.mode === "subway" ? r.color : MODE_COLOR[r.mode], mode: r.mode, route: r.id })))),
      ),
    );
  }

  /** `routes` must already be set, because station labels show their lines. */
  setPlaces(list: Place[], byStop: Map<string, Place>): void {
    this.places = byStop;
    const stations = list.filter((p) => p.station);
    this.whenReady(() => {
      this.source("stops").setData(this.points(list.filter((p) => !p.station), true));
      this.source("stations").setData(lines(stations.flatMap((p) => p.dots.map((at) => point(at, { id: p.id })))));
      const named = stations.map((p) => {
        const serving = asSigned(p.routes.flatMap((id) => this.routes.get(id) ?? []));
        const badges = `lines ${p.routes.join(" ")}`;
        if (!this.map.hasImage(badges)) this.map.addImage(badges, badgeStrip(serving, this.city.numbers.line), { pixelRatio: 2 });
        return point([p.lon, p.lat], { id: p.id, name: p.name, badges, lines: serving.length, outside: this.numbers(p.outside, 6) });
      });
      this.source("station-names").setData(lines(named));
    });
  }

  /** Route numbers in reading order: streetcars, then buses. Night routes only where nothing else stops. */
  private numbers(ids: string[], most = Infinity): string {
    const all = ids.flatMap((id) => this.routes.get(id) ?? []).sort((a, b) => Number(b.mode === "streetcar") - Number(a.mode === "streetcar") || a.short.localeCompare(b.short, "en", { numeric: true }));
    const day = all.filter((r) => !isNight(this.city, r.short));
    const shown = (day.length ? day : all).map((r) => r.short);
    return shown.slice(0, most).join(" · ") + (shown.length > most ? ` +${shown.length - most}` : "");
  }

  /** `folded` leaves a station's own stops as dots, because the station's label speaks for them. */
  private points(places: Place[], folded = false): GeoJSON.FeatureCollection {
    const again = repeats(places);
    return lines(
      places.map((p) => {
        const inside = folded && p.part !== null;
        const name = inside ? p.short : p.name;
        const numbers = this.numbers(p.routes);
        const modes = p.routes.map((id) => this.routes.get(id)?.mode);
        return point([p.lon, p.lat], {
          id: p.id,
          label: again.has(p.id) && !inside ? "" : [name, numbers].filter(Boolean).join("\n"),
          from: inside ? APART : 0,
          // For when stations are hidden, and a stop can't lean on its station's label.
          alone: again.has(p.id) ? "" : [p.name, numbers].filter(Boolean).join("\n"),
          streetcar: modes.includes("streetcar"),
          bus: modes.includes("bus"),
        });
      }),
    );
  }

  /** Only the focused line's stations, or the stops of the chosen kind, and never a second name for the chosen stop. */
  private filterStations(): void {
    const street = !this.focus && this.only !== "subway" ? this.only : null;
    const only = street ? (false as never) : this.focusStations && (["in", ["get", "id"], ["literal", this.focusStations]] as never);
    const chosen = ["!=", ["get", "id"], this.pinned?.id ?? ""];
    this.map.setFilter("stations", only);
    this.map.setFilter("station-names", ["all", only ?? true, chosen] as never);
    const near = ["<=", ["get", "from"], ["zoom"]];
    this.map.setFilter("focus-stop-names", ["all", chosen, near] as never);
    const served = street ? ["get", street] : this.focus !== null || !this.only;
    this.map.setFilter("live-stops", ["all", served] as never);
    this.map.setFilter("live-stop-names", ["all", chosen, served, street ? true : near] as never);
    this.map.setLayoutProperty("live-stop-names", "text-field", ["get", street ? "alone" : "label"]);
  }

  setVehicles(rows: VehicleRow[], modes: Map<string, Mode>): void {
    const now = unix();
    const next = new Map<string, Mover>();
    for (const [id, route, trip, lon, lat, bearing] of rows) {
      const mode = modes.get(route) ?? "bus";
      const old = this.movers.get(id);
      const at = old ? this.moverAt(old, now) : ([lon, lat] as [number, number]);
      const jumped = metres(at[0], at[1], lon, lat) > 1200;
      const same = old && !old.held && old.to[0] === lon && old.to[1] === lat;
      next.set(id, same ? { ...old, route, trip } : { route, trip, mode, color: MODE_COLOR[mode], from: jumped ? [lon, lat] : at, to: [lon, lat], t0: now, ...(bearing >= 0 ? { bearing } : { bearing: old && !jumped && metres(...old.to, lon, lat) > 20 ? towards(...old.to, lon, lat) : (old?.bearing ?? 0), guessed: true }) });
    }
    this.movers = next;
  }

  setTrains(trains: { route: string; live: Live; color: string }[]): void {
    this.trains = trains;
  }

  /** `serving` is for an open stop: only its routes' vehicles and lines are shown, however far the map is zoomed out. */
  setShown(mode: Mode | null, serving: string[] | null): void {
    this.only = mode;
    this.serving = serving && new Set(serving);
    this.whenReady(() => {
      this.map.setFilter("network", ["all", ["!=", ["get", "mode"], "subway"], mode ? ["==", ["get", "mode"], mode] : true, serving ? ["in", ["get", "route"], ["literal", serving]] : true] as never);
      this.map.setPaintProperty("network", "line-opacity", this.networkOpacity());
      this.tellNear();
      this.filterStations();
      for (const id of ["network-bed", "network-core"]) this.map.setLayoutProperty(id, "visibility", this.linesShown() ? "visible" : "none");
    });
  }

  /** The stops "Around here" lists first are named on the map; every other stop steps back to a faint dot. */
  setCatches(catches: Place[] | null): void {
    this.whenReady(() => {
      // A station has its own label already.
      const stops = (catches ?? []).filter((p) => !p.station);
      const names = new Set<string>();
      this.source("catch-stops").setData(lines(stops.map((p) => {
        const label = names.has(cornerKey(p)) ? "" : cornerOf(p);
        names.add(cornerKey(p));
        return point([p.lon, p.lat], { id: p.id, label });
      })));
      for (const name of ["circle-opacity", "circle-stroke-opacity"] as const) this.map.setPaintProperty("live-stops", name, catches ? 0.3 : 1);
      this.map.setLayerZoomRange("live-stop-names", catches ? 17 : 16, 24);
      this.map.triggerRepaint();
    });
  }

  private shows = (mode: Mode) => !this.only || this.only === mode;

  /**
   * How much of a street vehicle to show, 0 to 1. From far away, hundreds of buses say nothing a rider
   * can use, so unless they are asked for they grow in as the map gets close enough to tell them apart.
   */
  private presence(mode: Mode, route: string): number {
    if (!this.shows(mode) || (this.serving && !this.serving.has(route))) return 0;
    return this.only || this.serving ? 1 : nearness(mode, this.map.getZoom());
  }

  /** Lines on the street come and go with their vehicles, except that streetcar tracks stay as a faint hint. */
  private networkOpacity() {
    const by = (streetcar: number, bus: number) => ["match", ["get", "mode"], "bus", bus, streetcar];
    if (this.only || this.serving) return by(0.65, 0.3) as never;
    return ["interpolate", ["linear"], ["zoom"], NEAR.streetcar[0], by(0.3, 0), NEAR.streetcar[1], by(0.65, 0), NEAR.bus[0], by(0.65, 0), NEAR.bus[1], by(0.65, 0.3)] as never;
  }

  private tellNear(): void {
    const modes = (["subway", "streetcar", "bus"] as const).filter((m) => nearness(m, this.map.getZoom()) > 0);
    if (modes.join() === this.inView) return;
    this.inView = modes.join();
    this.onNear(modes);
  }

  private linesShown = () => !this.focus && this.shows("subway");

  setMe(at: { lon: number; lat: number } | null): void {
    if (!at) {
      this.rider = null;
      this.me.remove();
      if (this.camera === "me") this.setCamera("free");
      return;
    }
    const now = unix();
    const to: [number, number] = [at.lon, at.lat];
    const from = this.riderAt(now) ?? to;
    // Far off, as after a tunnel, it jumps: gliding there would draw a trip nobody made.
    const span = !this.rider || calm() || metres(...from, ...to) > 400 ? 0 : Math.max(0.2, Math.min(2, now - this.rider.t0));
    this.rider = { from, to, t0: now, span };
    this.me.setLngLat(this.riderAt(now)!).addTo(this.map);
    this.map.triggerRepaint();
  }

  private riderAt(now: number): [number, number] | null {
    const r = this.rider;
    if (!r) return null;
    const t = r.span ? Math.min(1, (now - r.t0) / r.span) : 1;
    return [r.from[0] + (r.to[0] - r.from[0]) * t, r.from[1] + (r.to[1] - r.from[1]) * t];
  }

  /** Whether the rider's dot is on its way to their latest location. */
  private walking = () => this.rider !== null && unix() - this.rider.t0 < this.rider.span + 1;

  /** Keeps the rider in the middle of the clear map. Only the middle: how far they zoomed in, and which way is up, is theirs. */
  private keepUp(): void {
    // A gesture, or the flight to the rider, goes first.
    if (this.camera !== "me" || !this.rider || this.map.isMoving()) return;
    const at = this.riderAt(unix())!;
    const [x, y] = this.clearMiddle();
    const dot = this.map.project(at);
    const off: [number, number] = [dot.x - x, dot.y - y];
    const far = Math.hypot(...off);
    const clock = performance.now();
    if (far < 0.3) return;
    if (far > 300) return this.toMe({});
    // Each step redraws the map, so small ones wait for each other.
    if (far < 3 && clock - this.keptUpAt < TICK * 0.9) return;
    const near = calm() ? 1 : 1 - Math.exp(-Math.min(0.2, (clock - this.keptUpAt) / 1000) / 0.3);
    this.keptUpAt = clock;
    const centre = this.map.project(this.map.getCenter());
    this.map.jumpTo({ center: this.map.unproject([centre.x + off[0] * near, centre.y + off[1] * near]) });
  }

  private toMe(more: maplibregl.EaseToOptions): void {
    if (this.rider) this.glide({ center: this.rider.to, ...this.offCentre(), duration: calm() ? 0 : 1000, ...more });
  }

  setFocus(focus: Focus | null, stops: Place[]): void {
    if (focus?.route.id !== this.focus?.route.id) this.handOver(this.focus, focus);
    this.focus = focus;
    this.whenReady(() => {
      this.map.setLayoutProperty("live-stop-names", "visibility", focus ? "none" : "visible");
      this.map.setLayoutProperty("network", "visibility", focus ? "none" : "visible");
      for (const id of ["network-bed", "network-core"]) this.map.setLayoutProperty(id, "visibility", this.linesShown() ? "visible" : "none");
      this.map.setLayoutProperty("live-stops", "visibility", focus?.trip ? "none" : "visible");
      this.source("focus-stops").setData(this.points(stops.filter((p) => !p.station)));
      this.focusStations = focus ? stops.filter((p) => p.station).map((p) => p.id) : null;
      if (!focus) {
        this.source("focus").setData(lines([]));
        this.source("gaps").setData(lines([]));
        this.layer.setTrail(null, "#fff");
        this.layer.trail = null;
        this.showPin(stops.length === 1 ? stops[0] : null);
        this.tag.remove();
        return;
      }
      const shapes = focus.trip ? [focus.trip.shape] : [...new Set(focus.lives.map((v) => v.shape))];
      this.source("focus").setData(lines((shapes.length ? shapes.map((s) => s.map((p) => [p[0], p[1]])) : focus.route.lines).map((l) => line(l, { color: focus.route.color }))));
      this.drawGaps();
      this.layer.setTrail(focus.trip ? focus.trip.shape : null, focus.route.color);
      this.showPin(focus.stop);
      if (!focus.trip) this.tag.remove();
    });
  }

  private showPin(stop: Place | null): void {
    this.pinned = stop;
    this.filterStations();
    // Beside its station's label, the stop only needs the rest of its name.
    const name = stop && (stop.part && !this.focus ? stop.short || stop.name : stop.name);
    this.source("pin").setData(lines(stop ? [point([stop.lon, stop.lat], { id: stop.id, name })] : []));
  }

  private drawGaps(): void {
    const f = this.focus;
    if (!f || f.trip || !hasSchedule(f.route)) {
      void this.source("gaps").setData(lines([]));
      return;
    }
    const now = unix();
    this.source("gaps").setData(
      lines(
        f.gaps.filter((g) => g.kind !== "normal" && g.behind.started && g.ahead.started).flatMap((g) => {
          const a = distanceAt(g.behind.knots, now);
          const ahead = along(g.ahead.shape, distanceAt(g.ahead.knots, now));
          // The vehicle ahead may be on another branch: stop where the shapes part.
          const pts: number[][] = [];
          for (let d = a; d < a + 9000; d += 40) {
            const p = along(g.behind.shape, d);
            pts.push([p.lon, p.lat]);
            if (metres(p.lon, p.lat, ahead.lon, ahead.lat) < 60) return [line(pts, { kind: g.kind })];
            if (d > g.behind.shape[g.behind.shape.length - 1][2]) break;
          }
          return [];
        }),
      ),
    );
  }

  /** Room taken by the panel, so the subject lands in the visible part of the map. */
  private padding() {
    const { clientWidth: w, clientHeight: h } = this.map.getContainer();
    const phone = w < 768;
    const over = this.covers();
    if (!over) return phone ? { top: 80, bottom: Math.round(h * 0.5), left: 40, right: 40 } : { top: 80, bottom: 100, left: 420, right: 80 };
    const box = this.map.getContainer().getBoundingClientRect();
    return phone
      ? { top: over.top.bottom - box.top + 24, bottom: box.bottom - over.bar.top + 20, left: 40, right: 40 }
      : { top: 70, bottom: box.bottom - over.bar.top + 40, left: over.panel.right - box.left + 50, right: 70 };
  }

  /** The middle of the part that no panel covers, in pixels. */
  private clearMiddle(): [number, number] {
    const { clientWidth: w, clientHeight: h } = this.map.getContainer();
    const { top, bottom, left, right } = this.padding();
    return [(w + left - right) / 2, (h + top - bottom) / 2];
  }

  private fit(bounds: maplibregl.LngLatBounds, opts: { pitch: number; bearing: number; maxZoom: number }): void {
    if (bounds.isEmpty()) return;
    // cameraForBounds adds the map's own padding (left by "ride along") to ours,
    // which leaves no room on a phone. Measure without it, then ease it away.
    const none = { top: 0, bottom: 0, left: 0, right: 0 };
    const kept = this.map.getPadding();
    this.map.setPadding(none);
    const cam = this.map.cameraForBounds(bounds as maplibregl.LngLatBoundsLike, { padding: this.padding(), maxZoom: opts.maxZoom, bearing: opts.bearing });
    this.map.setPadding(kept);
    if (!cam) return;
    this.glide({ ...cam, padding: none, pitch: opts.pitch, bearing: opts.bearing, duration: calm() ? 0 : 1600 });
  }

  private glide(to: maplibregl.EaseToOptions): void {
    const end = to.duration ? this.after(to) : null;
    this.map.easeTo(to);
    if (end) this.track(end);
  }

  /**
   * Leaves a close-up: climbs before it crosses the map, so streets don't rush past sideways,
   * then settles. Further takes longer.
   */
  private rise(to: maplibregl.EaseToOptions, instantly = false): void {
    if (instantly || calm()) {
      this.map.easeTo({ ...to, duration: 0 });
      return;
    }
    const end = this.after(to);
    const { lng, lat } = this.map.getCenter();
    const far = metres(lng, lat, ...end.center) / 12_000 + Math.abs(end.zoom - this.map.getZoom()) / 12;
    this.map.flyTo({ center: end.center, zoom: end.zoom, pitch: end.pitch, bearing: end.bearing, padding: end.padding, duration: 800 + 1000 * Math.min(1, far) });
    this.track(end);
  }

  /** How the map would look after a move, found by making it and undoing it before anything is drawn. */
  private after(to: maplibregl.EaseToOptions): MapLook {
    this.map.stop();
    const was = this.now();
    this.map.easeTo({ ...to, duration: 0 });
    const end = this.now();
    this.map.jumpTo(was);
    return end;
  }

  private now(): MapLook {
    const { lng, lat } = this.map.getCenter();
    const { top = 0, bottom = 0, left = 0, right = 0 } = this.map.getPadding();
    return { center: [lng, lat], zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing(), padding: { top, bottom, left, right } };
  }

  private track(end: MapLook): void {
    const mine = { to: end };
    this.gliding = mine;
    void this.map.once("moveend", () => {
      if (this.gliding === mine) this.gliding = null;
    });
  }

  /** How the map looks now, or is about to if it is on its way somewhere. */
  look(): Omit<Look, "scroll"> {
    const map = (this.camera === "free" || this.camera === "me") && this.gliding ? this.gliding.to : this.now();
    return { ...map, camera: this.camera, followZoom: this.followZoom };
  }

  /** Puts the map back as `look()` found it, following again if it was. */
  restore(look: Look, instantly = false): void {
    // The rider may have stopped sharing their location since.
    this.setCamera(look.camera === "me" && !this.rider ? "free" : look.camera);
    this.followZoom = look.followZoom;
    if (this.camera !== "free" && this.camera !== "me") return;
    const { center, zoom, pitch, bearing, padding } = look;
    // They have moved on while something else was open.
    if (this.camera === "me") return this.rise({ center: this.rider!.to, zoom, pitch, bearing, ...this.offCentre() }, instantly);
    this.rise({ center, zoom, pitch, bearing, padding }, instantly);
  }

  showCity(instantly = false): void {
    this.setCamera("free");
    const phone = this.map.getContainer().clientWidth < 768;
    const { top, bottom } = this.padding();
    this.rise({ ...CITY_ANGLE, center: (phone && this.city.phoneCentre) || this.city.centre, zoom: this.city.zoom[phone ? 1 : 0], offset: [0, phone ? (top - bottom) / 2 : 0], padding: { top: 0, bottom: 0, left: 0, right: 0 } }, instantly);
  }

  /** Back to the city's usual angle above the same spot, when there is no earlier look to return to. */
  riseHere(): void {
    this.setCamera("free");
    const { top, bottom, left, right } = this.padding();
    const offset: [number, number] = [(left - right) / 2, (top - bottom) / 2];
    const center = this.map.unproject(this.clearMiddle());
    this.rise({ ...CITY_ANGLE, center, zoom: Math.min(this.map.getZoom(), 13.5), offset, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  }

  showRoute(route: NetworkRoute): void {
    this.setCamera("free");
    const b = new maplibregl.LngLatBounds();
    route.lines.flat().forEach((p) => b.extend(p));
    this.fit(b, { pitch: 20, bearing: 0, maxZoom: 14 });
  }

  /** The whole line, with the followed vehicle still picked out on it. */
  showLine(v: Live): void {
    this.setCamera("free");
    const b = new maplibregl.LngLatBounds();
    v.shape.forEach((p) => b.extend([p[0], p[1]]));
    this.fit(b, { pitch: 20, bearing: 0, maxZoom: 14 });
  }

  /** Stop following: rise and settle where the vehicle was, instead of stopping dead. */
  letGo(): void {
    if (this.camera === "free") return;
    this.setCamera("free");
    this.glide({ zoom: Math.min(this.map.getZoom(), 15), pitch: 42, duration: calm() ? 0 : 1400 });
  }

  /** The compass button. */
  faceNorth(): void {
    if (this.camera === "me") return this.toMe({ bearing: 0, duration: calm() ? 0 : 700 });
    this.setCamera("free");
    this.glide({ bearing: 0, duration: calm() ? 0 : 700 });
  }

  showStop(stop: Place): void {
    this.closeUp(stop);
  }

  /** Goes to the rider and stays with them until they drag the map away or open something else. */
  followMe(): void {
    if (!this.rider) return;
    this.setCamera("me");
    // Wide enough to see what is a few minutes away, unless they are already closer.
    const zoom = this.map.getZoom();
    this.toMe({ zoom: isLocal(zoom) ? zoom : 14.9, pitch: CITY_ANGLE.pitch, duration: calm() ? 0 : 1400 });
  }

  private closeUp(at: { lon: number; lat: number }): void {
    this.setCamera("free");
    this.glide({ center: [at.lon, at.lat], zoom: 15.6, pitch: CITY_ANGLE.pitch, ...this.offCentre(), duration: calm() ? 0 : 1400 });
  }

  /** Puts a camera move's centre in the middle of the clear map. */
  private offCentre(): { padding: maplibregl.PaddingOptions; offset: [number, number] } {
    const { top, bottom, left, right } = this.padding();
    return { padding: { top: 0, bottom: 0, left: 0, right: 0 }, offset: [(left - right) / 2, (top - bottom) / 2] };
  }

  setCamera(c: Camera): void {
    if (this.camera === c && c === "free") return;
    this.camera = c;
    this.reframeAt = 0;
    this.chase = null;
    this.landsAt = null;
    this.followZoom = FOLLOW.zoom;
    this.onCamera(c);
    // Buildings give a ride its sense of place. Looking around, they only stand in front of the streets.
    this.whenReady(() => this.map.setPaintProperty("buildings", "fill-extrusion-opacity", c === "ride" ? 0.6 : 0.25));
    this.map.triggerRepaint();
  }

  /**
   * The city map draws a vehicle at its last GPS report, an open route where it should be by now: often 200 m on, where
   * the next bus was a moment ago. So each starts where it was last drawn, or the one you pressed seems to become another.
   */
  private handOver(from: Focus | null, to: Focus | null): void {
    const now = unix();
    const byTrip = new Map([...this.movers.values()].map((m) => [m.trip, m]));
    for (const v of from?.lives ?? []) {
      const m = byTrip.get(v.trip);
      const d = this.shown.get(v.trip);
      if (!m || d === undefined || v.offRoute) continue;
      const { lon, lat } = along(v.shape, d);
      m.held = [lon, lat];
    }
    this.lags.clear();
    for (const v of to?.lives ?? []) {
      const m = byTrip.get(v.trip);
      const metres = m && !v.offRoute ? apart(v.shape, ...this.moverAt(m, now), distanceAt(v.knots, now)) : null;
      if (metres === null) continue;
      this.shown.delete(v.trip);
      this.lags.set(v.trip, { metres, since: now });
    }
  }

  /** Metres along its route where a vehicle belongs, still catching up if its route was just opened. */
  private due(v: Live, at: number): number {
    const lag = this.lags.get(v.trip);
    return distanceAt(v.knots, at) + (lag ? lagLeft(lag.metres, at - lag.since) : 0);
  }

  /** The line a vehicle is drawn along, and how far along it. Off its route, that is a straight one through its GPS, not where predictions put it. */
  private path(v: Live, d: number, now: number): { shape: ShapePoint[]; d: number } {
    const m = v.offRoute ? [...this.movers.values()].find((m) => m.trip === v.trip) : undefined;
    if (!m) return { shape: v.shape, d };
    const [lon, lat] = this.moverAt(m, now);
    const turn = (m.bearing * Math.PI) / 180;
    const back: ShapePoint = [lon - (Math.sin(turn) * STRAIGHT) / (111320 * Math.cos((lat * Math.PI) / 180)), lat - (Math.cos(turn) * STRAIGHT) / 111320, 0];
    return { shape: [back, [lon, lat, STRAIGHT]], d: STRAIGHT };
  }

  private moverAt(m: Mover, now: number): [number, number] {
    if (m.held) return m.held;
    const t = Math.min(1, (now - m.t0) / GLIDE);
    return [m.from[0] + (m.to[0] - m.from[0]) * t, m.from[1] + (m.to[1] - m.from[1]) * t];
  }

  /** Smoothed distance along the route, so a new prediction never makes a vehicle jump. */
  private eased(v: Live, now: number, dt: number): number {
    const target = this.due(v, now);
    const was = this.shown.get(v.trip);
    let d = target;
    if (was !== undefined && Math.abs(target - was) < 400) {
      const step = was + (target - was) * (1 - Math.exp(-dt / 2));
      d = target < was ? Math.max(step, was - 2 * dt) : step;
    }
    this.shown.set(v.trip, d);
    return d;
  }

  private size = (mode: Mode, route: string) => (mode === "subway" ? trainOf(this.city, route) : SIZE[mode]);

  /** Seen from far away, full-size vehicles would hide the lines they run on. */
  private shrink = () => Math.max(0.6, Math.min(1, (this.map.getZoom() - 8.5) / 3.7));

  /** Least length and width in pixels. Vehicles grow as you zoom in, and get closer to their real proportions. */
  private least(mode: Mode, boost = 1): [number, number] {
    const k = Math.max(boost, 1 + Math.max(0, Math.min(1.1, (this.map.getZoom() - 14.5) * 0.75)));
    return [LEAST[mode][0] * k * Math.min(1.35, 1 + 0.35 * (k - 1)), LEAST[mode][1] * k];
  }

  /** Gives a car its real looks once it is wide enough on screen to show them. `width` is without the growth from being pointed at, which must not change its paint. */
  private dress(car: Car, route: string, mode: Mode, i: number, cars: number, plain = false, faded = 0, width = car.width): Car {
    const vehicle = this.city.models[mode === "subway" ? route : mode];
    const real = (width / metresPerPixel(this.map) / LEAST[mode][1] - REAL[0]) / (REAL[1] - REAL[0]);
    if (!vehicle || plain || real <= 0) return car;
    const { piece, back } = pieceAt(vehicle, i, cars);
    return { ...car, bearing: car.bearing + (back ? 180 : 0), model: { piece, real: Math.min(1, real) * (1 - faded) } };
  }

  /** How far a vehicle has faded because another route is lit, and how much bigger it is because the pointer is on it. */
  private stands(route: string, trip: string): { faded: number; lift: number } {
    return { faded: this.lit && route !== this.lit ? this.light : 0, lift: this.aim?.trip === trip ? 1.6 : 1 };
  }

  private fadedColor = (color: string, faded: number) => (faded ? mix(color, LAYERS[this.theme].fade, faded * FADED) : color);

  private place(route: string, v: Live, metresAlong: number, mode: Mode, color: string, boost: number, out: Drawn, plain = false): void {
    const [cars, len, width, height] = this.size(mode, route);
    const mpp = metresPerPixel(this.map) * this.shrink();
    const { faded, lift } = this.stands(route, v.trip);
    const [least, slim] = this.least(mode, boost * lift);
    const paint = this.fadedColor(color, faded);
    const long = Math.max(1, (least * mpp) / (cars * len)) * len;
    const wide = Math.max(width, slim * mpp);
    const tall = height * Math.min(wide / width, 6);
    const { shape, d } = this.path(v, metresAlong, unix());
    const head = along(shape, d);
    const body: [number, number][] = [[head.lon, head.lat]];
    for (let i = 0; i < cars; i++) {
      const p = along(shape, Math.max(0, d - (i + 0.5) * long));
      out.cars.push(this.dress({ ...p, length: long, width: wide, height: tall, color: paint }, route, mode, i, cars, plain, faded, Math.max(width, this.least(mode, boost)[1] * mpp)));
      const q = along(shape, Math.max(0, d - (i + 1) * long));
      body.push([q.lon, q.lat]);
    }
    const badge = this.bullet(route, v.trip, v.pattern.head, head, tall, mode, color, out);
    this.seen.push({ route, trip: v.trip, lon: head.lon, lat: head.lat, live: v, body, half: wide / 2, badge });

    const tail = along(shape, Math.max(0, d - cars * long));
    if (v.started) {
      out.glows.push({ ...head, length: wide * 4 * (1 - faded), width: wide * 0.8, color: "#fff6dc" });
      out.glows.push({ ...tail, bearing: tail.bearing + 180, length: wide * 5 * (1 - faded), width: wide * 0.6, color });
    }
  }

  /** Without a bearing from the agency, a vehicle faces the way its route goes where it is, once that route's schedule is read. */
  private face(m: Mover): void {
    const bound = m.guessed && this.map.getZoom() > 13 ? this.boundOf(m.route, m.trip, { lon: m.to[0], lat: m.to[1] }) : undefined;
    if (!bound) return;
    const at = snap(bound.shape, ...m.to);
    if (at.off < MAX_OFF_ROUTE) m.bearing = along(bound.shape, at.d).bearing;
    m.guessed = false;
  }

  /** Positions come without the branch, the direction or, in Vancouver, which way the vehicle faces, so those wait for the route's schedule, read once one of its vehicles is on screen. */
  private boundOf(route: string, trip: string, at: { lon: number; lat: number }): Bound | undefined {
    const known = this.known.get(route);
    if (known !== undefined) return known?.(trip);
    const { x, y } = this.map.project([at.lon, at.lat]);
    const { clientWidth: w, clientHeight: h } = this.map.getContainer();
    if (x < 0 || y < 0 || x > w || y > h) return undefined;
    this.known.set(route, null);
    this.heads(route).then(
      (heads) => {
        this.known.set(route, heads);
        if (!this.gone) this.map.triggerRepaint();
      },
      // Until then it shows the number alone.
      () => setTimeout(() => this.known.delete(route), 30_000),
    );
    return undefined;
  }

  /** The line's number at the front. Surface routes only once there is room to read them: that depends on the zoom alone. */
  private bullet(route: string, trip: string, head: string | undefined, at: { lon: number; lat: number; bearing: number }, height: number, mode: Mode, color: string, out: Drawn): Seen["badge"] {
    const { faded, lift } = this.stands(route, trip);
    const r = this.routes.get(route);
    if (!r || (this.map.getZoom() < { subway: 13, streetcar: 13.4, bus: 14.6 }[mode] && !this.focus && lift === 1)) return null;
    const round = mode === "subway";
    const size = (round ? 20 : 28) * (lift > 1 ? 1.3 : 1);
    const bullet: Bullet = { lon: at.lon, lat: at.lat, height, text: lettered(this.city, r, head ?? this.boundOf(route, trip, at)?.head), color, round, night: !!r.night && color === r.color, size, opacity: 1 - faded * FADED, heading: round ? at.bearing : undefined };
    // The one pointed at goes over the rest.
    (lift > 1 ? out.raised : out.bullets).push(bullet);
    return { height, size };
  }

  private frame(): void {
    this.drawnAt = performance.now();
    const now = unix();
    const dt = Math.min(1, now - this.lastFrame3d);
    this.lastFrame3d = now;
    const out: Drawn = { cars: [], glows: [], bullets: [], raised: [] };
    const step = calm() ? 1 : dt / LIGHTING;
    this.light = Math.max(0, Math.min(1, this.light + (this.aim && this.aim.route === this.lit ? step : -step)));
    if (!this.light && this.aim?.route !== this.lit) this.lit = null;
    this.seen = [];
    const f = this.focus;

    if (f) {
      for (const v of f.lives) {
        const mine = v === f.trip;
        // Not started: that vehicle may still be out on its previous trip.
        if (!mine && !v.started) continue;
        this.place(f.route.id, v, this.eased(v, now, dt), f.route.mode, f.trip ? (mine ? f.route.color : "#7b8492") : hasSchedule(f.route) ? STATUS_COLOR[statusOf(v.late)] : f.route.color, mine ? 3.4 : f.trip ? 1.3 : 1.6, out, !mine && (f.trip !== null || hasSchedule(f.route)));
      }
      if (f.trip) this.follow(f, f.trip, now, dt);
    } else {
      const mpp = metresPerPixel(this.map) * this.shrink();
      for (const m of this.movers.values()) {
        const grown = this.presence(m.mode, m.route);
        if (!grown) continue;
        this.face(m);
        const [lon, lat] = this.moverAt(m, now);
        const [n, len, wide, height] = this.size(m.mode, m.route);
        const { faded, lift } = this.stands(m.route, m.trip);
        const [long, slim] = this.least(m.mode, lift);
        const length = Math.max(n * len, long * mpp) * grown;
        const width = Math.max(wide, slim * mpp) * grown;
        const tall = height * Math.min(width / wide, 6);
        const turn = (m.bearing * Math.PI) / 180;
        const [dx, dy] = [(Math.sin(turn) * length) / 2 / (111320 * Math.cos((lat * Math.PI) / 180)), (Math.cos(turn) * length) / 2 / 111320];
        const color = this.fadedColor(m.color, faded);
        // Its route's shape isn't loaded here, so a streetcar's sections stay in a straight line.
        for (let i = 0; i < n; i++) {
          const k = 1 - (2 * i + 1) / n;
          out.cars.push(this.dress({ lon: lon + dx * k, lat: lat + dy * k, bearing: m.bearing, length: length / n, width, height: tall, color }, m.route, m.mode, i, n, false, faded, Math.max(wide, this.least(m.mode)[1] * mpp)));
        }
        // The body says bus or streetcar. The number is coloured as on its stop's sign: regular, express or night.
        const badge = this.bullet(m.route, m.trip, undefined, { lon, lat, bearing: m.bearing }, tall, m.mode, this.routes.get(m.route)?.color ?? m.color, out);
        this.seen.push({ route: m.route, trip: m.trip, lon, lat, body: [[lon + dx, lat + dy], [lon - dx, lat - dy]], half: width / 2, badge });
      }
      if (this.shows("subway")) {
        for (const { route, live, color } of this.trains) {
          if (!live.started) continue;
          this.place(route, live, this.eased(live, now, dt), "subway", color, this.city.live ? 1 : 1.2, out);
        }
      }
    }
    this.layer.cars = out.cars;
    this.layer.glows = out.glows;
    this.layer.bullets = [...out.bullets, ...out.raised];
    this.showHover(now);

    if (f && !f.trip && now - this.lastFrame > 2) {
      this.lastFrame = now;
      this.drawGaps();
    }
    if (this.rider) {
      if (this.walking()) this.me.setLngLat(this.riderAt(now)!);
      // Moving the camera inside a frame is not allowed, so do it just after.
      if (this.camera === "me") queueMicrotask(() => !this.gone && this.keepUp());
    }
    if (this.camera === "ride" || this.camera === "watch" || (this.light > 0 && this.light < 1)) this.map.triggerRepaint();
  }

  /**
   * Pointing at a vehicle lights its whole route and fades everything else. With a route or a
   * vehicle already open, the map shows only that route, so there the vehicle just stands out.
   */
  private pointAt(hit: Seen | null, now: number): void {
    const at = this.hoverAt;
    if (!hit || !at) this.aim = null;
    else if (hit.trip !== this.aim?.trip || at.dist(this.aim.at) > REST) this.aim = { trip: hit.trip, route: hit.route, at, since: now };
    const route = this.focus ? null : (this.aim?.route ?? null);
    const r = route === null ? undefined : this.routes.get(route);
    // Another vehicle on the same route needs no second wait.
    if (r && route !== this.lit && now - this.aim!.since >= DWELL) {
      this.lit = route;
      const draw = (shapes: ShapePoint[][]) => this.source("lit").setData(lines([...r.lines, ...shapes.map((l) => l.map((p) => [p[0], p[1]]))].map((l) => line(l, { color: r.color }))));
      const trains = this.trains.filter((t) => t.route === route);
      draw([...new Set(trains.map((t) => t.live.shape))]);
      // The network has one line each way, so the branches that vehicles are on now are added.
      const running = [...this.movers.values()].filter((m) => m.route === route).map((m) => m.trip);
      if (!trains.length) this.paths(r.id, running).then((shapes) => void (!this.gone && this.lit === route && draw(shapes)), () => undefined);
      // Read from the map, because the ground's colour follows the theme.
      this.map.setPaintProperty("veil", "background-color", this.map.getPaintProperty("ground", "background-color") as string);
    }
    this.showLit(route !== null && route === this.lit);
  }

  private showLit(on: boolean): void {
    const shown = on ? this.lit : null;
    if (shown === this.litShown) return;
    this.litShown = shown;
    this.map.setPaintProperty("veil", "background-opacity", on ? VEIL : 0);
    this.map.setPaintProperty("lit", "line-opacity", on ? 0.85 : 0);
    this.map.triggerRepaint();
  }

  private follow(f: Focus, v: Live, now: number, dt: number): void {
    const d = this.shown.get(v.trip) ?? 0;
    const real = this.path(v, d, now);
    const p = along(real.shape, real.d);
    const left = f.stopAt === null || real.shape !== v.shape ? null : f.stopAt - d;
    this.layer.trail = left !== null && left > 5 ? { from: d, to: f.stopAt! } : null;
    this.label(this.tag, v, d, now);
    this.tag.setLngLat([p.lon, p.lat]).addTo(this.map);

    if (this.camera === "ride") {
      // Moving the camera inside a frame is not allowed, so do it just after.
      queueMicrotask(() => this.camera === "ride" && this.ride(v, p, dt));
    } else if (this.camera === "watch" && now > this.reframeAt) {
      const first = this.reframeAt === 0;
      this.reframeAt = now + 12;
      const to = f.stopAt === null ? d : Math.max(f.stopAt, d);
      const b = new maplibregl.LngLatBounds([p.lon, p.lat], [p.lon, p.lat]);
      for (let i = 0; i <= 40; i++) {
        const q = along(v.shape, d + ((to - d) * i) / 40);
        b.extend([q.lon, q.lat]);
      }
      // Look back up the line from the stop, so the vehicle comes towards you.
      const s = along(v.shape, to);
      const kx = Math.cos((s.lat * Math.PI) / 180);
      const back = to - d > 80 ? (Math.atan2((p.lon - s.lon) * kx, p.lat - s.lat) * 180) / Math.PI : p.bearing + 180;
      const bearing = first ? back : this.map.getBearing();
      setTimeout(() => {
        if (this.camera === "watch") this.fit(b, { pitch: 52, bearing, maxZoom: 16.8 });
      });
    }
  }

  /** Fly to where the vehicle will be, then keep up with it. */
  private ride(v: Live, p: { lon: number; lat: number; bearing: number }, dt: number): void {
    const { top, bottom, left, right } = this.padding();
    const padding = { top: Math.max(0, top - bottom), bottom: Math.max(0, bottom - top), left: Math.max(0, left - right), right: 0 };
    const clock = performance.now();
    if (this.landsAt === null) {
      const fly = calm() ? 0 : FOLLOW.fly;
      this.landsAt = clock + fly;
      const ahead = (this.shown.get(v.trip) ?? 0) + this.due(v, unix() + fly / 1000) - this.due(v, unix());
      const { shape, d } = this.path(v, ahead, unix());
      const q = along(shape, d);
      const to = { center: [q.lon, q.lat] as [number, number], zoom: this.followZoom, pitch: FOLLOW.pitch, bearing: q.bearing + FOLLOW.side, padding };
      if (fly) this.map.flyTo({ ...to, duration: fly });
      else this.map.jumpTo(to);
      return;
    }
    if (clock < this.landsAt) return;
    if (!this.chase) {
      const c = this.map.getCenter();
      this.chase = { lon: c.lng, lat: c.lat, bearing: this.map.getBearing(), zoom: this.map.getZoom(), padding };
    }
    const c = this.chase;
    const near = 1 - Math.exp(-dt / 0.35);
    const turn = ((((p.bearing + FOLLOW.side - c.bearing + 540) % 360) + 360) % 360) - 180;
    c.lon += (p.lon - c.lon) * near;
    c.lat += (p.lat - c.lat) * near;
    c.bearing += turn * (1 - Math.exp(-dt / 0.9));
    c.zoom += (this.followZoom - c.zoom) * (1 - Math.exp(-dt / 0.2));
    // Folding the panel moves the middle of the visible map. Drift there instead of jumping.
    const settle = 1 - Math.exp(-dt / 0.3);
    const to = (k: keyof typeof padding) => c.padding[k] + (padding[k] - c.padding[k]) * settle;
    c.padding = { top: to("top"), bottom: to("bottom"), left: to("left"), right: to("right") };
    this.map.jumpTo({ center: [c.lon, c.lat], zoom: c.zoom, pitch: FOLLOW.pitch, bearing: c.bearing, padding: c.padding });
  }

  /** Two lines on the map: where it goes, after its line's badge if `route` is given, then the next stop and how far off it is. */
  private label(marker: maplibregl.Marker, v: Live, d: number, now: number, route?: NetworkRoute): void {
    const { next, left } = between(v, d);
    const stop = v.pattern.stops[next];
    const time = timeAt(v, stop, now);
    const place = withoutWay(this.places.get(stop)?.name ?? "");
    const eta = time === null || time - now < 45 ? null : `${Math.max(1, Math.floor((time - now) / 60))} min`;
    const text = [`to ${headed(v)}`, [left < 40 ? `At ${place}` : `Next ${place}`, left >= 40 && formatDistance(left), left >= 40 && eta, v.scheduled && "scheduled"].filter(Boolean).join(" · ")];
    const el = marker.getElement();
    const key = [route?.id, route && v.pattern.head, ...text].join("\n");
    if (el.dataset.text === key) return;
    el.dataset.text = key;
    el.replaceChildren(...text.map((t, i) => Object.assign(document.createElement(i ? "span" : "b"), { textContent: t })));
    if (route) el.firstElementChild!.prepend(this.badge(route, lettered(this.city, route, v.pattern.head)), " ");
  }

  private showHover(now: number): void {
    const found = this.hoverAt && !this.map.isMoving() ? this.nearest(this.hoverAt, 8) : null;
    const hit = found && found.trip !== this.focus?.trip?.trip ? found : null;
    const overStop = this.hoverAt && !hit && !this.map.isMoving() ? this.stopAt(this.hoverAt) : null;
    this.pointAt(hit, now);
    this.showCard(overStop, now);
    if (this.hoverAt && !this.map.isMoving()) this.map.getCanvas().style.cursor = hit || overStop ? "pointer" : "";
    if (!hit) {
      this.hover.remove();
      return;
    }
    if (hit.live) this.label(this.hover, hit.live, this.shown.get(hit.trip) ?? 0, now, this.routes.get(hit.route));
    else {
      const el = this.hover.getElement();
      const r = this.routes.get(hit.route);
      el.replaceChildren(...(r ? [this.badge(r, lettered(this.city, r, this.boundOf(hit.route, hit.trip, hit)?.head)), ` ${r.name}`] : [hit.route]));
      delete el.dataset.text;
    }
    this.hover.setLngLat([hit.lon, hit.lat]).addTo(this.map);
  }

  /**
   * Pointing at a stop: its label gives way to a card with what is coming. The card waits for the
   * times so that it appears once, complete. Only when they are slow does it appear without them.
   */
  private showCard(id: string | null, now: number): void {
    const place = id && id !== this.pinned?.id ? this.places.get(id) : undefined;
    if (place !== this.over?.place) {
      if (this.over) this.fade(this.over.place, false);
      this.card.remove();
      const known = place && this.read.get(place.id);
      const fresh = known && now - known.at < REREAD ? known : null;
      this.over = place ? { place, since: now, asked: fresh?.at ?? 0, coming: fresh?.coming ?? null, side: null } : null;
    }
    const over = this.over;
    if (!over) return;
    // A pointer passing by shouldn't ask for anything.
    if (now - over.since > 0.15 && now - over.asked > REREAD) {
      over.asked = now;
      this.arrivals(over.place).then(
        (coming) => {
          over.coming = coming;
          if (coming.length) this.read.set(over.place.id, { at: now, coming });
        },
        () => (over.coming ??= []),
      );
    }
    if (!over.coming && now - over.since < PATIENCE) return;
    const changed = this.fill(over.place, over.coming, now);
    if (over.side && !changed) return;
    if (!over.side) {
      this.fade(over.place, true);
      this.card.setLngLat([over.place.lon, over.place.lat]).addTo(this.map);
    }
    // It stays on its side as it grows, unless it no longer fits there.
    if (!over.side || this.blocked(over.place, over.side)) over.side = this.clearest(over.place);
    this.card.setOffset(this.beside(over.side));
  }

  private fade(place: Place, gone: boolean): void {
    for (const source of ["stops", "focus-stops", "catch-stops", "station-names"]) this.map.setFeatureState({ source, id: place.id }, { gone });
  }

  private badge(r: NetworkRoute, number: string): HTMLElement {
    const b = Object.assign(document.createElement("i"), { className: `badge badge--${r.night ? "night" : r.mode}`, textContent: number });
    b.style.cssText = `--c:${r.color};--on:${ink(r.color)}`;
    return b;
  }

  /** Writes the card. True when it changed, and so may have changed size. */
  private fill(place: Place, coming: Arrivals[] | null, now: number): boolean {
    const beside = place.part && !this.focus;
    const title = beside ? place.short || place.name : place.name;
    const wait = (t: number) => (t - now < 45 ? "now" : String(Math.max(1, Math.floor((t - now) / 60))));
    const rows = (coming ?? []).filter((a) => a.next.some((n) => n.time > now - 15)).slice(0, 4).map((a) => {
      const times = a.next.filter((n) => n.time > now - 15).slice(0, 2).map((n) => wait(n.time));
      const r = this.routes.get(a.route);
      return { route: a.route, number: r ? lettered(this.city, r, a.next[0].v.pattern.head) : "", head: a.head, times: times.join(", ") + (times[times.length - 1] === "now" ? "" : " min") };
    });
    const planned = (coming ?? []).filter((a) => a.next[0].v.scheduled);
    const timetable = !planned.length ? "" : planned.length === coming?.length ? "Times from the timetable" : `Scheduled, not live: ${this.numbers([...new Set(planned.map((a) => a.route))], 4)}`;
    const listed = new Set(rows.map((r) => r.route));
    const rest = this.numbers([...place.routes, ...place.outside].filter((id) => !listed.has(id)), 8);
    const el = this.card.getElement();
    const key = JSON.stringify([place.id, title, rows, rest, timetable, !coming]);
    if (el.dataset.text === key) return false;
    el.dataset.text = key;
    const make = (tag: string, className: string, ...inside: (Node | string)[]) => {
      const e = Object.assign(document.createElement(tag), { className });
      e.append(...inside);
      return e;
    };
    el.replaceChildren(
      make("b", "", title),
      ...rows.filter((r) => this.routes.has(r.route)).map((r) => make("div", "card-row", this.badge(this.routes.get(r.route)!, r.number), make("span", "", r.head), make("b", "", r.times))),
      ...(rest ? [make("div", "card-rest", rows.length ? `Also ${rest}` : rest)] : []),
      ...(coming ? [] : [make("div", "card-rest", "Getting times")]),
      ...(timetable ? [make("div", "card-rest", timetable)] : []),
    );
    return true;
  }

  /** How far the card's middle is from its stop, so that its near edge stays put whatever its size. */
  private beside([x, y]: Side): [number, number] {
    const el = this.card.getElement();
    const gap = x && y ? 8 : 16;
    return [x * (gap + el.offsetWidth / 2), y * (gap + el.offsetHeight / 2)];
  }

  /** Where the card would be on the map, in pixels. */
  private boxAt(place: Place, side: Side): { x: number; y: number; w: number; h: number } {
    const { offsetWidth: w, offsetHeight: h } = this.card.getElement();
    const at = this.map.project([place.lon, place.lat]);
    const [dx, dy] = this.beside(side);
    return { x: at.x + dx - w / 2, y: at.y + dy - h / 2, w, h };
  }

  /** How many things the card would be cut off by: the map's edge and the panels. */
  private blocked(place: Place, side: Side): number {
    const { x, y, w, h } = this.boxAt(place, side);
    const box = this.map.getContainer().getBoundingClientRect();
    const over = this.covers();
    const outside = x < 6 || y < 6 || x + w > box.width - 6 || y + h > box.height - 6;
    const under = (over ? [over.panel, over.bar, over.top] : []).filter((r) => x < r.right - box.left + 6 && x + w > r.left - box.left - 6 && y < r.bottom - box.top + 6 && y + h > r.top - box.top - 6);
    return Number(outside) + under.length;
  }

  /** The side of a stop where the card hides the fewest other labels, stops and lines' ends. */
  private clearest(place: Place): Side {
    let best = SIDES[0];
    let least = Infinity;
    for (const side of SIDES) {
      const { x, y, w, h } = this.boxAt(place, side);
      const hits = new Set(this.map.queryRenderedFeatures([[x, y], [x + w, y + h]], { layers: ["pin", "station-names", "stations", "live-stops", "live-stop-names", "focus-stops", "focus-stop-names", "catch-stops", "catch-stop-names"] }).map((f) => `${f.layer.id} ${f.properties.id}`));
      const own = [...hits].filter((k) => k.endsWith(` ${place.id}`)).length;
      const cost = hits.size - own + 100 * this.blocked(place, side);
      if (cost < least) [best, least] = [side, cost];
    }
    return best;
  }

  private nearest(point: maplibregl.Point, within: number): (Seen & { px: number }) | null {
    const mpp = metresPerPixel(this.map);
    let best: (Seen & { px: number }) | null = null;
    for (const s of this.seen) {
      const at = s.body.map((p) => this.map.project(p));
      let px = Infinity;
      for (let i = 1; i < at.length; i++) px = Math.min(px, toSegment(point, at[i - 1], at[i]));
      // Zero anywhere on the vehicle itself, so a stop beside it can't win.
      px = Math.max(0, px - s.half / mpp);
      // Its number counts as part of it. It floats, so on a tilted map it sits above the vehicle's front.
      if (s.badge) {
        const at = this.map.project([s.lon, s.lat]);
        const up = (s.badge.height / mpp) * Math.sin((this.map.getPitch() * Math.PI) / 180);
        px = Math.min(px, Math.max(0, Math.hypot(point.x - at.x, point.y - at.y + up) - s.badge.size / 2));
      }
      if (px < (best?.px ?? within)) best = { ...s, px };
    }
    return best;
  }

  private stopAt(point: maplibregl.Point): string | null {
    if (!this.ready) return null;
    const hit = this.map.queryRenderedFeatures([[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]], { layers: ["station-names", "stations", "catch-stops", "live-stops", "focus-stops"] })[0];
    return hit ? String(hit.properties.id) : null;
  }

  private click(point: maplibregl.Point): void {
    const stop = this.stopAt(point);
    const best = this.nearest(point, matchMedia("(pointer: coarse)").matches ? 16 : 9);
    // Pressing the train you already picked goes back to following it.
    if (best && best.trip === this.focus?.trip?.trip && (!stop || best.px < 3)) return this.setCamera("ride");
    if (best && (!stop || best.px < 3)) this.onPick({ trip: best.trip, route: best.route });
    else if (stop) this.onPick({ stop });
  }
}

/** Pixels from a point to a line between two others. */
function toSegment(p: maplibregl.Point, a: maplibregl.Point, b: maplibregl.Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
}
