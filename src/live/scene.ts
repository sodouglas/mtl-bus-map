/** Owns the map: camera, lines, stops, labels, and feeding the 3D layer every frame. */
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { Mode, NetworkRoute, StopRow, VehicleRow } from "../../shared/liveTypes";
import { mapStyle } from "./mapStyle";
import { along, distanceAt, metres, type Gap, type Live, type Status, statusOf } from "./motion";
import type { City } from "./cities";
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
  stop: StopRow | null;
}

export type Pick = { trip: string; route: string } | { stop: string };
export type Camera = "watch" | "ride" | "free";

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

const GLIDE = 30;
const unix = () => Date.now() / 1000;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const lines = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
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
  private seen: { route: string; trip: string; lon: number; lat: number }[] = [];
  private lastFrame = 0;
  private lastFrame3d = 0;
  private reframeAt = 0;
  private heading: number | null = null;
  private readonly tag: maplibregl.Marker;
  private readonly pin: maplibregl.Marker;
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
    this.me = new maplibregl.Marker({ element: el("me") });

    this.layer.onFrame = () => this.frame();
    this.map.on("style.load", () => this.setup());
    this.map.on("click", (e) => this.click(e.point));
    for (const ev of ["dragstart", "wheel", "rotatestart", "pitchstart"] as const) {
      this.map.on(ev, (e) => {
        if ((e as { originalEvent?: unknown }).originalEvent && this.camera !== "free") this.setCamera("free");
      });
    }
    for (const id of ["live-stops", "focus-stops"]) {
      this.map.on("mouseenter", id, () => (this.map.getCanvas().style.cursor = "pointer"));
      this.map.on("mouseleave", id, () => (this.map.getCanvas().style.cursor = ""));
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
    for (const id of ["network", "focus", "gaps", "stops", "focus-stops"]) this.map.addSource(id, { type: "geojson", data: empty });
    const wide = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 10, a, 17, b] as never;
    this.map.addLayer({ id: "network", type: "line", source: "network", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["match", ["get", "mode"], "subway", 3, "streetcar", 1.6, 0.8], "line-opacity": ["match", ["get", "mode"], "bus", 0.22, this.city.live ? 0.55 : 0.4] } }, "buildings");
    this.map.addLayer({ id: "focus", type: "line", source: "focus", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": wide(3, 9), "line-opacity": 0.4 } }, "buildings");
    this.map.addLayer({ id: "gaps", type: "line", source: "gaps", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["match", ["get", "kind"], "long", "#dd6b10", "#8a3ffc"], "line-width": wide(6, 16), "line-opacity": 0.75 } }, "buildings");
    this.map.addLayer(this.layer, firstLabel);
    const dot = (id: string, source: string, minzoom: number) =>
      this.map.addLayer({ id, type: "circle", source, minzoom, paint: { "circle-radius": wide(2, 6), "circle-color": "#ffffff", "circle-stroke-color": "#2a2f37", "circle-stroke-width": 1.5 } }, "vehicles-3d");
    dot("live-stops", "stops", 14.5);
    dot("focus-stops", "focus-stops", 11.5);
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
    this.whenReady(() =>
      this.source("network").setData(
        // Night routes duplicate day ones, so the city view leaves them out.
        lines(sorted.filter((r) => !/^3\d\d$/.test(r.short)).flatMap((r) => r.lines.map((l) => line(l, { color: r.mode === "subway" ? r.color : MODE_COLOR[r.mode], mode: r.mode })))),
      ),
    );
  }

  setStops(stops: StopRow[]): void {
    this.whenReady(() => this.source("stops").setData(this.points(stops)));
  }

  private points(stops: StopRow[]): GeoJSON.FeatureCollection {
    return lines(stops.map((s) => ({ type: "Feature", properties: { id: s[0] }, geometry: { type: "Point", coordinates: [s[2], s[3]] } })));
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

  setFocus(focus: Focus | null, stops: StopRow[]): void {
    this.focus = focus;
    this.whenReady(() => {
      this.map.setLayoutProperty("network", "visibility", focus ? "none" : "visible");
      this.map.setLayoutProperty("live-stops", "visibility", focus?.trip ? "none" : "visible");
      this.source("focus-stops").setData(this.points(stops));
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

  private showPin(stop: StopRow | null): void {
    if (!stop) {
      this.pin.remove();
      return;
    }
    this.pin.getElement().textContent = stop[1].replace(/ - .*Platform.*$/, "");
    this.pin.setLngLat([stop[2], stop[3]]).addTo(this.map);
  }

  private drawGaps(): void {
    const f = this.focus;
    if (!f || f.trip) {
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
    this.map.easeTo({ ...cam, padding: none, pitch: opts.pitch, bearing: opts.bearing, duration: calm() ? 0 : 1600 });
  }

  showCity(): void {
    this.setCamera("free");
    const phone = this.map.getContainer().clientWidth < 768;
    const { top, bottom } = this.padding();
    this.map.easeTo({ center: this.city.centre, zoom: this.city.zoom[phone ? 1 : 0], pitch: 35, bearing: -17, offset: [0, phone ? (top - bottom) / 2 : 0], padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: calm() ? 0 : 1400 });
  }

  showRoute(route: NetworkRoute): void {
    this.setCamera("free");
    const b = new maplibregl.LngLatBounds();
    route.lines.flat().forEach((p) => b.extend(p));
    this.fit(b, { pitch: 20, bearing: 0, maxZoom: 14 });
  }

  showStop(stop: StopRow): void {
    this.setCamera("free");
    const { top, bottom, left, right } = this.padding();
    this.map.easeTo({ center: [stop[2], stop[3]], zoom: 15.6, pitch: 50, padding: { top: 0, bottom: 0, left: 0, right: 0 }, offset: [(left - right) / 2, (top - bottom) / 2], duration: calm() ? 0 : 1400 });
  }

  setCamera(c: Camera): void {
    if (this.camera === c && c === "free") return;
    this.camera = c;
    this.reframeAt = 0;
    this.heading = null;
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
    const want = { subway: 20, streetcar: 15, bus: 9 }[mode] * boost;
    const long = Math.max(1, (want * mpp) / (cars * len));
    const fat = Math.max(1, (3.6 * boost * mpp) / width);
    const head = along(v.shape, d);
    this.seen.push({ route, trip: v.trip, lon: head.lon, lat: head.lat });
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
        this.place(f.route.id, v, this.eased(v, now, dt), f.route.mode, f.trip ? (mine ? f.route.color : "#8d95a1") : v.scheduled ? f.route.color : STATUS_COLOR[statusOf(v.late)], mine ? 4.5 : f.trip ? 1.4 : 1.8, cars);
      }
      if (f.trip) this.follow(f, f.trip, now);
    } else {
      const mpp = metresPerPixel(this.map);
      for (const m of this.movers.values()) {
        if (this.hiddenModes.has(m.mode)) continue;
        const [lon, lat] = this.moverAt(m, now);
        const [n, len, width, height] = this.size(m.mode);
        const length = Math.max(n * len, (m.mode === "bus" ? 6 : 11) * mpp);
        const fat = Math.max(1, (m.mode === "bus" ? 2.4 : 3.2) * mpp / width);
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

    if (f && !f.trip && now - this.lastFrame > 2) {
      this.lastFrame = now;
      this.drawGaps();
    }
    if (this.camera !== "free") this.map.triggerRepaint();
  }

  private follow(f: Focus, v: Live, now: number): void {
    const d = this.shown.get(v.trip) ?? 0;
    const p = along(v.shape, d);
    const left = f.stopAt === null ? null : f.stopAt - d;
    this.layer.trail = left !== null && left > 5 ? { from: d, to: f.stopAt! } : null;
    this.tag.getElement().textContent = [f.route.short, v.scheduled && "scheduled", left !== null && left >= 5 && formatDistance(left)].filter(Boolean).join(" · ");
    this.tag.setLngLat([p.lon, p.lat]).addTo(this.map);

    if (this.camera === "ride") {
      const turn = this.heading === null ? 0 : ((p.bearing - this.heading + 540) % 360) - 180;
      this.heading = this.heading === null ? p.bearing : this.heading + turn * 0.04;
      // Moving the camera inside a frame is not allowed, so do it just after.
      queueMicrotask(() => {
        if (this.camera !== "ride") return;
        const { top, bottom, left: l, right } = this.padding();
        this.map.jumpTo({ center: [p.lon, p.lat], zoom: 17.6, pitch: 66, bearing: this.heading!, padding: { top: Math.max(0, top - bottom), bottom: Math.max(0, bottom - top), left: Math.max(0, l - right), right: 0 } });
      });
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

  private click(point: maplibregl.Point): void {
    const stop = this.map.queryRenderedFeatures([[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]], { layers: ["live-stops", "focus-stops"] })[0];
    let best: { route: string; trip: string } | null = null;
    let near = 18;
    for (const s of this.seen) {
      const q = this.map.project([s.lon, s.lat]);
      const px = Math.hypot(q.x - point.x, q.y - point.y);
      if (px < near) {
        near = px;
        best = s;
      }
    }
    if (best && (!stop || near < 9)) this.onPick({ trip: best.trip, route: best.route });
    else if (stop) this.onPick({ stop: String(stop.properties.id) });
  }
}

export function formatDistance(m: number): string {
  return m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}
