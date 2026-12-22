/** Owns the map: camera, lines, stops, labels, and feeding the 3D layer every frame. */
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { Mode, NetworkRoute, VehicleRow } from "../../shared/liveTypes";
import { mapStyle } from "./mapStyle";
import { badgeStrip } from "./badges";
import { along, between, distanceAt, metres, timeAt, type Gap, type Live, type Status, statusOf } from "./motion";
import { headed, type Place } from "./stations";
import type { City } from "./cities";
import type { Look } from "./trail";
import { SIZE, VehicleLayer, metresPerPixel, type Car } from "./vehicles3d";

maplibregl.setWorkerUrl(workerUrl);

export const STATUS_COLOR: Record<Status, string> = { early: "#2f6fde", ontime: "#1f9462", late: "#dd6b10" };
export const MODE_COLOR: Record<Mode, string> = { subway: "#d9a90b", streetcar: "#da251d", bus: "#56657c" };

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
export type Camera = "watch" | "ride" | "free";

/**
 * Whether early, late and bunched mean anything. TTC's subway trip IDs point at timetable
 * trips hours away from the real ones, so only buses and streetcars can be compared.
 */
export const hasSchedule = (route: NetworkRoute, city: City) => city.live && route.mode !== "subway";

interface Mover {
  route: string;
  trip: string;
  mode: Mode;
  color: string;
  from: [number, number];
  to: [number, number];
  t0: number;
  bearing: number;
}

interface Seen {
  route: string;
  trip: string;
  lon: number;
  lat: number;
  live?: Live;
}

const GLIDE = 30;
/** Following: close enough to see a whole train, from behind and to one side. */
const FOLLOW = { zoom: 16.7, pitch: 60, side: -32, fly: 2400 };
const unix = () => Date.now() / 1000;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const lines = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const point = (coordinates: [number, number], properties: GeoJSON.GeoJsonProperties): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates } });
const line = (coordinates: number[][], properties: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates } });

export class Scene {
  onPick: (p: Pick) => void = () => undefined;
  onCamera: (c: Camera) => void = () => undefined;

  private readonly map: maplibregl.Map;
  private readonly layer: VehicleLayer;
  private readonly city: City;
  private ready = false;
  private queue: (() => void)[] = [];
  private movers = new Map<string, Mover>();
  private trains: { route: string; live: Live; color: string }[] = [];
  private hiddenModes = new Set<Mode>();
  private focus: Focus | null = null;
  private camera: Camera = "free";
  private shown = new Map<string, number>();
  private seen: Seen[] = [];
  private routes = new Map<string, NetworkRoute>();
  private places = new Map<string, Place>();
  private pinned: Place | null = null;
  private focusStations: string[] | null = null;
  private hoverAt: maplibregl.Point | null = null;
  private lastFrame = 0;
  private lastFrame3d = 0;
  private reframeAt = 0;
  /** The moving camera's own position, eased towards the vehicle. Null until it has flown there. */
  private chase: { lon: number; lat: number; bearing: number; zoom: number } | null = null;
  private landsAt: number | null = null;
  private followZoom = FOLLOW.zoom;
  /** While the page itself is moving a free camera: where to, if that is a remembered look. */
  private gliding: { to: Look | null } | null = null;
  private readonly tag: maplibregl.Marker;
  private readonly pin: maplibregl.Marker;
  private readonly hover: maplibregl.Marker;
  private readonly me: maplibregl.Marker;
  private timer = 0;

  constructor(container: HTMLElement, city: City) {
    this.city = city;
    this.layer = new VehicleLayer(city.centre);
    const dark = matchMedia("(prefers-color-scheme: dark)");
    this.map = new maplibregl.Map({
      container,
      style: mapStyle(dark.matches),
      center: city.centre,
      zoom: city.zoom[container.clientWidth < 768 ? 1 : 0],
      pitch: 35,
      bearing: -17,
      maxPitch: 72,
      minZoom: 9.5,
      attributionControl: false,
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: city.credit }), "bottom-right");
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");

    const el = (cls: string) => Object.assign(document.createElement("div"), { className: cls });
    this.tag = new maplibregl.Marker({ element: el("tag"), anchor: "bottom", offset: [0, -40] });
    this.pin = new maplibregl.Marker({ element: el("pin"), anchor: "bottom" });
    this.hover = new maplibregl.Marker({ element: el("tag tag--hover"), anchor: "bottom", offset: [0, -16] });
    this.me = new maplibregl.Marker({ element: el("me") });

    this.layer.onFrame = () => this.frame();
    this.map.on("style.load", () => this.setup());
    this.map.on("click", (e) => this.click(e.point));
    this.map.on("wheel", (e) => {
      // Zooming in on the train you follow shouldn't lose it.
      if (this.camera !== "ride") return;
      e.preventDefault();
      this.followZoom = Math.max(13.5, Math.min(18.5, this.followZoom - e.originalEvent.deltaY / 400));
    });
    for (const ev of ["dragstart", "zoomstart", "rotatestart", "pitchstart"] as const) {
      this.map.on(ev, (e) => {
        if ((e as { originalEvent?: unknown }).originalEvent && this.camera !== "free") this.setCamera("free");
      });
    }
    if (matchMedia("(hover: hover)").matches) {
      this.map.on("mousemove", (e) => (this.hoverAt = e.point));
      this.map.on("mouseout", () => (this.hoverAt = null));
    }
    // City movement is slow, so it needs far fewer frames than following a vehicle.
    this.timer = window.setInterval(() => {
      if (!document.hidden && this.camera === "free") this.map.triggerRepaint();
    }, 80);
  }

  destroy(): void {
    clearInterval(this.timer);
    this.map.remove();
  }

  private setup(): void {
    const empty = lines([]);
    const firstLabel = "street-names";
    for (const id of ["network", "focus", "gaps", "stops", "focus-stops", "stations", "station-names"]) this.map.addSource(id, { type: "geojson", data: empty });
    const wide = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 10, a, 17, b] as never;
    this.map.addLayer({ id: "network", type: "line", source: "network", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["match", ["get", "mode"], "subway", 3, "streetcar", 1.6, 0.8], "line-opacity": ["match", ["get", "mode"], "bus", 0.22, this.city.live ? 0.55 : 0.4] } }, "buildings");
    this.map.addLayer({ id: "focus", type: "line", source: "focus", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": wide(3, 9), "line-opacity": 0.4 } }, "buildings");
    this.map.addLayer({ id: "gaps", type: "line", source: "gaps", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["match", ["get", "kind"], "long", "#dd6b10", "#8a3ffc"], "line-width": wide(6, 16), "line-opacity": 0.75 } }, "buildings");
    this.map.addLayer(this.layer, firstLabel);
    const dot = (id: string, source: string, minzoom: number) =>
      this.map.addLayer({ id, type: "circle", source, minzoom, paint: { "circle-radius": wide(2, 6), "circle-color": "#ffffff", "circle-stroke-color": "#2a2f37", "circle-stroke-width": 1.5 } }, "vehicles-3d");
    dot("live-stops", "stops", 14.5);
    dot("focus-stops", "focus-stops", 11.5);
    this.map.addLayer({ id: "stations", type: "circle", source: "stations", paint: { "circle-radius": wide(2.5, 8), "circle-color": "#ffffff", "circle-stroke-color": "#2a2f37", "circle-stroke-width": wide(1.2, 2.5) } }, "vehicles-3d");

    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const ink = { "text-color": dark ? "#f2f4f7" : "#1c2026", "text-halo-color": dark ? "#1b1e23" : "#ffffff", "text-halo-width": 1.6 };
    const beside = { "text-variable-anchor": ["left", "right", "top", "bottom"] as never, "text-radial-offset": 0.8, "text-justify": "auto" as const, "text-max-width": 11 };
    const stopName = (id: string, source: string, minzoom: number) =>
      this.map.addLayer({ id, type: "symbol", source, minzoom, layout: { ...beside, "text-field": ["get", "label"], "text-font": ["Noto Sans Regular"], "text-size": 11.5 }, paint: ink });
    stopName("live-stop-names", "stops", 16);
    stopName("focus-stop-names", "focus-stops", 13);
    const name = ["get", "name"];
    this.map.addLayer({
      id: "station-names", type: "symbol", source: "station-names", minzoom: 10,
      layout: {
        ...beside,
        "text-field": ["format", name, {}, "\n", {}, ["image", ["get", "badges"]], {}] as never,
        "text-font": ["Noto Sans Bold"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 11, 11, 15, 14],
        "text-line-height": 1.35,
        // Interchanges matter most when there isn't room for every name.
        "symbol-sort-key": ["-", 0, ["get", "lines"]],
      },
      paint: ink,
    });
    this.ready = true;
    this.queue.forEach((f) => f());
    this.queue = [];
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
        lines(sorted.filter((r) => !/^3\d\d$/.test(r.short)).flatMap((r) => r.lines.map((l) => line(l, { color: r.mode === "subway" ? r.color : MODE_COLOR[r.mode], mode: r.mode })))),
      ),
    );
  }

  /** `routes` must already be set, because station labels show their lines. */
  setPlaces(list: Place[], byStop: Map<string, Place>): void {
    this.places = byStop;
    const stations = list.filter((p) => p.station);
    this.whenReady(() => {
      this.source("stops").setData(this.points(list.filter((p) => !p.station)));
      this.source("stations").setData(lines(stations.flatMap((p) => p.dots.map((at) => point(at, { id: p.id })))));
      const named = stations.map((p) => {
        const serving = p.routes.flatMap((id) => this.routes.get(id) ?? []);
        const badges = `lines ${p.routes.join(" ")}`;
        if (!this.map.hasImage(badges)) this.map.addImage(badges, badgeStrip(serving), { pixelRatio: 2 });
        return point([p.lon, p.lat], { id: p.id, name: p.name, badges, lines: serving.length });
      });
      this.source("station-names").setData(lines(named));
    });
  }

  private points(places: Place[]): GeoJSON.FeatureCollection {
    const label = (p: Place) => {
      const all = p.routes.map((id) => this.routes.get(id)?.short ?? id);
      // Night routes shadow the day ones, so name them only where nothing else stops.
      const day = all.filter((r) => !/^3\d\d$/.test(r));
      return `${p.name}\n${(day.length ? day : all).join(" · ")}`;
    };
    return lines(places.map((p) => point([p.lon, p.lat], { id: p.id, label: label(p) })));
  }

  /** Only the focused line's stations, and never a second name under the pin. */
  private filterStations(): void {
    const only = this.focusStations && (["in", ["get", "id"], ["literal", this.focusStations]] as never);
    this.map.setFilter("stations", only);
    this.map.setFilter("station-names", ["all", only ?? true, ["!=", ["get", "id"], this.pinned?.id ?? ""]] as never);
  }

  setVehicles(rows: VehicleRow[], modes: Map<string, Mode>): void {
    const now = unix();
    const next = new Map<string, Mover>();
    for (const [id, route, trip, lon, lat, bearing] of rows) {
      const mode = modes.get(route) ?? "bus";
      const old = this.movers.get(id);
      const at = old ? this.moverAt(old, now) : ([lon, lat] as [number, number]);
      const jumped = metres(at[0], at[1], lon, lat) > 1200;
      const same = old && old.to[0] === lon && old.to[1] === lat;
      next.set(id, same ? { ...old, route, trip } : { route, trip, mode, color: MODE_COLOR[mode], from: jumped ? [lon, lat] : at, to: [lon, lat], t0: now, bearing });
    }
    this.movers = next;
  }

  setTrains(trains: { route: string; live: Live; color: string }[]): void {
    this.trains = trains;
  }

  setHiddenModes(modes: Set<Mode>): void {
    this.hiddenModes = modes;
    const shown = (["subway", "streetcar", "bus"] as Mode[]).filter((m) => !modes.has(m));
    this.whenReady(() => this.map.setFilter("network", ["in", ["get", "mode"], ["literal", shown]]));
  }

  setMe(at: { lon: number; lat: number } | null): void {
    if (at) this.me.setLngLat([at.lon, at.lat]).addTo(this.map);
    else this.me.remove();
  }

  setFocus(focus: Focus | null, stops: Place[]): void {
    this.focus = focus;
    this.whenReady(() => {
      this.map.setLayoutProperty("live-stop-names", "visibility", focus ? "none" : "visible");
      this.map.setLayoutProperty("network", "visibility", focus ? "none" : "visible");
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
      this.source("focus").setData(lines(shapes.map((s) => line(s.map((p) => [p[0], p[1]]), { color: focus.route.color }))));
      this.drawGaps();
      this.layer.setTrail(focus.trip ? focus.trip.shape : null, focus.route.color);
      this.showPin(focus.stop);
      if (!focus.trip) this.tag.remove();
    });
  }

  private showPin(stop: Place | null): void {
    this.pinned = stop;
    this.filterStations();
    if (!stop) {
      this.pin.remove();
      return;
    }
    this.pin.getElement().textContent = stop.name;
    this.pin.setLngLat([stop.lon, stop.lat]).addTo(this.map);
  }

  private drawGaps(): void {
    const f = this.focus;
    if (!f || f.trip || !hasSchedule(f.route, this.city)) {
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
    return w < 768 ? { top: 70, bottom: Math.round(h * 0.5), left: 40, right: 50 } : { top: 90, bottom: 90, left: 430, right: 90 };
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

  private glide(to: maplibregl.EaseToOptions, look: Look | null = null): void {
    this.map.easeTo(to);
    if (!to.duration) return;
    const mine = { to: look };
    this.gliding = mine;
    void this.map.once("moveend", () => {
      if (this.gliding === mine) this.gliding = null;
    });
  }

  /** How the map looks now. Null when it is part way through framing a view, which isn't worth keeping. */
  look(): Omit<Look, "scroll"> | null {
    if (this.camera === "free" && this.gliding) return this.gliding.to;
    const { lng, lat } = this.map.getCenter();
    const { top = 0, bottom = 0, left = 0, right = 0 } = this.map.getPadding();
    return { center: [lng, lat], zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing(), padding: { top, bottom, left, right }, camera: this.camera, followZoom: this.followZoom };
  }

  /** Puts the map back as `look()` found it, following again if it was. */
  restore(look: Look, instantly = false): void {
    this.setCamera(look.camera);
    this.followZoom = look.followZoom;
    if (look.camera !== "free") return;
    const { center, zoom, pitch, bearing, padding } = look;
    this.glide({ center, zoom, pitch, bearing, padding, duration: instantly || calm() ? 0 : 1000 }, look);
  }

  showCity(): void {
    this.setCamera("free");
    const phone = this.map.getContainer().clientWidth < 768;
    const { top, bottom } = this.padding();
    this.glide({ center: this.city.centre, zoom: this.city.zoom[phone ? 1 : 0], pitch: 35, bearing: -17, offset: [0, phone ? (top - bottom) / 2 : 0], padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: calm() ? 0 : 1400 });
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

  showStop(stop: Place): void {
    this.closeUp(stop);
  }

  showMe(at: { lon: number; lat: number }): void {
    this.closeUp(at);
  }

  private closeUp(at: { lon: number; lat: number }): void {
    this.setCamera("free");
    const { top, bottom, left, right } = this.padding();
    this.glide({ center: [at.lon, at.lat], zoom: 15.6, pitch: 50, padding: { top: 0, bottom: 0, left: 0, right: 0 }, offset: [(left - right) / 2, (top - bottom) / 2], duration: calm() ? 0 : 1400 });
  }

  setCamera(c: Camera): void {
    if (this.camera === c && c === "free") return;
    this.camera = c;
    this.reframeAt = 0;
    this.chase = null;
    this.landsAt = null;
    this.followZoom = FOLLOW.zoom;
    this.onCamera(c);
    this.map.triggerRepaint();
  }

  private moverAt(m: Mover, now: number): [number, number] {
    const t = Math.min(1, (now - m.t0) / GLIDE);
    return [m.from[0] + (m.to[0] - m.from[0]) * t, m.from[1] + (m.to[1] - m.from[1]) * t];
  }

  /** Smoothed distance along the route, so a new prediction never makes a vehicle jump. */
  private eased(v: Live, now: number, dt: number): number {
    const target = distanceAt(v.knots, now);
    const was = this.shown.get(v.trip);
    let d = target;
    if (was !== undefined && Math.abs(target - was) < 400) {
      const step = was + (target - was) * (1 - Math.exp(-dt / 2));
      d = target < was ? Math.max(step, was - 2 * dt) : step;
    }
    this.shown.set(v.trip, d);
    return d;
  }

  private size = (mode: Mode) => (mode === "subway" ? this.city.train : SIZE[mode]);

  private place(route: string, v: Live, d: number, mode: Mode, color: string, boost: number, out: Car[]): void {
    const [cars, len, width, height] = this.size(mode);
    const mpp = metresPerPixel(this.map);
    const want = { subway: 30, streetcar: 23, bus: 15 }[mode] * boost;
    const long = Math.max(1, (want * mpp) / (cars * len));
    const fat = Math.max(1, (5.4 * boost * mpp) / width);
    const head = along(v.shape, d);
    this.seen.push({ route, trip: v.trip, lon: head.lon, lat: head.lat, live: v });
    for (let i = 0; i < cars; i++) {
      const p = along(v.shape, Math.max(0, d - (i + 0.5) * len * long));
      out.push({ ...p, length: len * long, width: width * fat, height: height * Math.min(fat, 6), color });
    }
  }

  private frame(): void {
    const now = unix();
    const dt = Math.min(1, now - this.lastFrame3d);
    this.lastFrame3d = now;
    const cars: Car[] = [];
    this.seen = [];
    const f = this.focus;

    if (f) {
      for (const v of f.lives) {
        const mine = v === f.trip;
        // Not started: that vehicle may still be out on its previous trip.
        if (!mine && !v.started) continue;
        this.place(f.route.id, v, this.eased(v, now, dt), f.route.mode, f.trip ? (mine ? f.route.color : "#8d95a1") : hasSchedule(f.route, this.city) ? STATUS_COLOR[statusOf(v.late)] : f.route.color, mine ? 4 : f.trip ? 1.4 : 1.8, cars);
      }
      if (f.trip) this.follow(f, f.trip, now, dt);
    } else {
      const mpp = metresPerPixel(this.map);
      for (const m of this.movers.values()) {
        if (this.hiddenModes.has(m.mode)) continue;
        const [lon, lat] = this.moverAt(m, now);
        const [n, len, width, height] = this.size(m.mode);
        const length = Math.max(n * len, (m.mode === "bus" ? 13 : 19) * mpp);
        const fat = Math.max(1, (m.mode === "bus" ? 5 : 6) * mpp / width);
        cars.push({ lon, lat, bearing: m.bearing, length, width: width * fat, height: height * Math.min(fat, 6), color: m.color });
        this.seen.push({ route: m.route, trip: m.trip, lon, lat });
      }
      if (!this.hiddenModes.has("subway")) {
        for (const { route, live, color } of this.trains) {
          if (!live.started) continue;
          this.place(route, live, this.eased(live, now, dt), "subway", color, this.city.live ? 1 : 1.7, cars);
        }
      }
    }
    this.layer.cars = cars;
    this.showHover(now);

    if (f && !f.trip && now - this.lastFrame > 2) {
      this.lastFrame = now;
      this.drawGaps();
    }
    if (this.camera !== "free") this.map.triggerRepaint();
  }

  private follow(f: Focus, v: Live, now: number, dt: number): void {
    const d = this.shown.get(v.trip) ?? 0;
    const p = along(v.shape, d);
    const left = f.stopAt === null ? null : f.stopAt - d;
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
      const b = new maplibregl.LngLatBounds();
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
      const ahead = (this.shown.get(v.trip) ?? 0) + distanceAt(v.knots, unix() + fly / 1000) - distanceAt(v.knots, unix());
      const q = along(v.shape, ahead);
      const to = { center: [q.lon, q.lat] as [number, number], zoom: this.followZoom, pitch: FOLLOW.pitch, bearing: q.bearing + FOLLOW.side, padding };
      if (fly) this.map.flyTo({ ...to, duration: fly });
      else this.map.jumpTo(to);
      return;
    }
    if (clock < this.landsAt) return;
    if (!this.chase) {
      const c = this.map.getCenter();
      this.chase = { lon: c.lng, lat: c.lat, bearing: this.map.getBearing(), zoom: this.map.getZoom() };
    }
    const c = this.chase;
    const near = 1 - Math.exp(-dt / 0.35);
    const turn = ((((p.bearing + FOLLOW.side - c.bearing + 540) % 360) + 360) % 360) - 180;
    c.lon += (p.lon - c.lon) * near;
    c.lat += (p.lat - c.lat) * near;
    c.bearing += turn * (1 - Math.exp(-dt / 0.9));
    c.zoom += (this.followZoom - c.zoom) * (1 - Math.exp(-dt / 0.2));
    this.map.jumpTo({ center: [c.lon, c.lat], zoom: c.zoom, pitch: FOLLOW.pitch, bearing: c.bearing, padding });
  }

  /** Two lines on the map: where it goes, then the next stop and how far off it is. */
  private label(marker: maplibregl.Marker, v: Live, d: number, now: number): void {
    const { next, left } = between(v, d);
    const stop = v.pattern.stops[next];
    const time = timeAt(v, stop, now);
    const place = this.places.get(stop)?.name ?? "";
    const eta = time === null || time - now < 45 ? null : `${Math.max(1, Math.floor((time - now) / 60))} min`;
    const text = [`to ${headed(v)}`, [left < 40 ? `At ${place}` : `Next ${place}`, left >= 40 && formatDistance(left), left >= 40 && eta, v.scheduled && "scheduled"].filter(Boolean).join(" · ")];
    const el = marker.getElement();
    if (el.dataset.text === text.join("\n")) return;
    el.dataset.text = text.join("\n");
    el.replaceChildren(...text.map((t, i) => Object.assign(document.createElement(i ? "span" : "b"), { textContent: t })));
  }

  private showHover(now: number): void {
    const found = this.hoverAt && !this.map.isMoving() ? this.nearest(this.hoverAt, 16) : null;
    const hit = found && found.trip !== this.focus?.trip?.trip ? found : null;
    const overStop = this.hoverAt && !hit && !this.map.isMoving() && this.stopAt(this.hoverAt);
    if (this.hoverAt && !this.map.isMoving()) this.map.getCanvas().style.cursor = hit || overStop ? "pointer" : "";
    if (!hit) {
      this.hover.remove();
      return;
    }
    if (hit.live) this.label(this.hover, hit.live, this.shown.get(hit.trip) ?? 0, now);
    else {
      const el = this.hover.getElement();
      const r = this.routes.get(hit.route);
      el.textContent = r ? `${r.short} ${r.name}` : hit.route;
      delete el.dataset.text;
    }
    this.hover.setLngLat([hit.lon, hit.lat]).addTo(this.map);
  }

  private nearest(point: maplibregl.Point, within: number): (Seen & { px: number }) | null {
    let best: (Seen & { px: number }) | null = null;
    for (const s of this.seen) {
      const q = this.map.project([s.lon, s.lat]);
      const px = Math.hypot(q.x - point.x, q.y - point.y);
      if (px < (best?.px ?? within)) best = { ...s, px };
    }
    return best;
  }

  private stopAt(point: maplibregl.Point): string | null {
    if (!this.ready) return null;
    const hit = this.map.queryRenderedFeatures([[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]], { layers: ["station-names", "stations", "live-stops", "focus-stops"] })[0];
    return hit ? String(hit.properties.id) : null;
  }

  private click(point: maplibregl.Point): void {
    const stop = this.stopAt(point);
    const best = this.nearest(point, 18);
    if (best && (!stop || best.px < 9)) this.onPick({ trip: best.trip, route: best.route });
    else if (stop) this.onPick({ stop });
  }
}

export function formatDistance(m: number): string {
  return m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}
