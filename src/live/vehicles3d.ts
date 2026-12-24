/** The Three.js half of the map: vehicles and the light trail to your stop. */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Mode, ShapePoint } from "../../shared/liveTypes";
import { ink } from "./badges";
import type { City } from "./cities";
import { pieceGeometry, type Piece } from "./models";
import type { Sky } from "./sky";

const EARTH = 40075016.686;
const mercX = (lon: number) => (180 + lon) / 360;
const mercY = (lat: number) => (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
/** Real dimensions in metres: [cars, length of each, width, height]. Trains differ by city. */
export const SIZE: Record<Exclude<Mode, "subway">, [number, number, number, number]> = {
  streetcar: [5, 6, 2.5, 3.8],
  bus: [1, 12.2, 2.6, 3.2],
};

export interface Car {
  lon: number;
  lat: number;
  bearing: number;
  length: number;
  width: number;
  height: number;
  color: string;
  /** Drawn as this real vehicle, going from `color` (0) to its own paint (1). */
  model?: { piece: Piece; real: number };
  /** A line around it, in metres, so it can't blend into a track of its own colour. */
  outline?: { width: number; color: string };
}

/** Light ahead of a train. */
export interface Glow {
  lon: number;
  lat: number;
  bearing: number;
  length: number;
  width: number;
  color: string;
}

/** The line's number, floating at the front of a vehicle. */
export interface Bullet {
  lon: number;
  lat: number;
  height: number;
  text: string;
  color: string;
  /** A line's circle, rather than a route's plate. */
  round: boolean;
  /** Coloured on white, rather than white on the colour. */
  night: boolean;
  size: number;
  /** From 0, unseen, to 1. */
  opacity: number;
  /** Which way it is going. Adds a point on that side, so a train's number can't pass for a station's. */
  heading?: number;
}

const MAX_CARS = 6000;
const MAX_MODELS = 1600;
const MAX_OUTLINES = 3000;
const MAX_GLOWS = 1200;
const MAX_BULLETS = 900;
/** The pointed shape behind a number is this much bigger, to leave room for its tip. */
const POINTER = 1.9;

/** A tunnel-shaped cross-section, so trains read as smooth tubes rather than bricks. 1×1×1, facing +y. */
function tubeGeometry(): THREE.BufferGeometry {
  const face = new THREE.Shape();
  face.moveTo(-0.5, 0.08);
  face.lineTo(-0.5, 0.62);
  face.bezierCurveTo(-0.5, 0.9, -0.34, 1, 0, 1);
  face.bezierCurveTo(0.34, 1, 0.5, 0.9, 0.5, 0.62);
  face.lineTo(0.5, 0.08);
  return new THREE.ExtrudeGeometry(face, { depth: 0.985, bevelEnabled: false, curveSegments: 5 }).rotateX(Math.PI / 2).translate(0, 0.4925, 0);
}

/** One car, 1×1×1, facing +y. Vertex colours are tinted by each vehicle's colour. */
function carGeometry(): THREE.BufferGeometry {
  const shaded = (g: THREE.BufferGeometry, shade: number) => {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.deleteAttribute("uv");
    flat.setAttribute("color", new THREE.BufferAttribute(new Float32Array(flat.getAttribute("position").count * 3).fill(shade), 3));
    return flat;
  };
  const box = (w: number, l: number, h: number, z: number, shade: number) => shaded(new THREE.BoxGeometry(w, l, h).translate(0, 0, z), shade);
  return mergeGeometries([
    shaded(tubeGeometry(), 1),
    box(1.02, 0.86, 0.2, 0.52, 0.2), // side windows
    box(0.72, 0.99, 0.26, 0.56, 0.14), // windscreens
    box(0.9, 1, 0.5, 0.36, 0.3), // the dark gangway that shows between cars
  ])!;
}

/** Blends each vehicle from one flat colour to its real paint. Dark parts stay a little darker throughout. */
function paintMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float real;")
      .replace("#include <color_vertex>", `#include <color_vertex>
        vColor.rgb = mix(instanceColor.rgb * min(1.0, 0.5 + 1.2 * max(color.r, max(color.g, color.b))), color.rgb, real);`);
  };
  return material;
}

/** Sends the GPU only the first `count` entries. The buffers have room for far more vehicles than are ever drawn, and sending all of it cost 600 kB a frame. */
function send(attribute: THREE.BufferAttribute | null, count: number): void {
  if (!attribute || !count) return;
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** Light on the track: 1×1, its bright end at the origin, fading out along +y. */
function glowGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.62, 1, 0, -0.62, 1, 0], 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute([1, 1, 1, 0.85, 1, 1, 1, 0.85, 1, 1, 1, 0, 1, 1, 1, 0], 4));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** The badges drawn lately, in one texture of 16 × 16 cells. */
const CELLS = 16;
const CELL = 64;
/** Texture pixels per unit of a cell: a plate with a letter is drawn smaller in its cell, then shown bigger. */
const SHARP = 1.5;

interface Cell {
  key: string;
  at: number;
  /** How much wider than a two-digit plate it is. */
  wide: number;
}

export class VehicleLayer implements CustomLayerInterface {
  readonly id = "vehicles-3d";
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  /** Called before each frame to refill everything below. */
  onFrame: () => void = () => undefined;
  cars: Car[] = [];
  glows: Glow[] = [];
  bullets: Bullet[] = [];
  trail: { from: number; to: number; right: number } | null = null;

  private renderer: THREE.WebGLRenderer | null = null;
  private map: MapLibreMap | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly mesh: THREE.InstancedMesh;
  private readonly outline: THREE.InstancedMesh;
  private readonly models = new Map<Piece, THREE.InstancedMesh>();
  private readonly paint = paintMaterial();
  private readonly glow: THREE.InstancedMesh;
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly numbers: City["numbers"];
  private readonly atlas = document.createElement("canvas");
  private readonly cells = new Map<string, Cell>();
  private drawn = 0;
  private readonly ribbon: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private ribbonShape: ShapePoint[] | null = null;
  private readonly model: THREE.Matrix4;
  /** Metres east and north of the city centre: small numbers, so the GPU keeps its precision. */
  private readonly local: (lon: number, lat: number) => [number, number];
  private readonly ambient = new THREE.HemisphereLight(0xffffff, 0xb4b9c2);
  private readonly sun = new THREE.DirectionalLight(0xffffff);
  /** Clouds' shadows drifting over the ground, under everything else drawn here. */
  private readonly clouds: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The sun's light spreading over the map from its side of the screen, and the sun itself when low. */
  private readonly glare: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private sky: Sky | null = null;
  /** The part of the map no panel covers, in CSS pixels. The sun sits on its edge. */
  clear: () => { left: number; right: number; top: number; bottom: number } = () => ({ left: 0, top: 0, right: this.map!.getContainer().clientWidth, bottom: this.map!.getContainer().clientHeight });
  private readonly dummy = new THREE.Object3D();
  private readonly tint = new THREE.Color();
  private readonly spot = new THREE.Vector4();

  constructor([lon0, lat0]: [number, number], numbers: City["numbers"]) {
    this.numbers = numbers;
    const unit = 1 / (EARTH * Math.cos((lat0 * Math.PI) / 180));
    const ox = mercX(lon0);
    const oy = mercY(lat0);
    this.local = (lon, lat) => [(mercX(lon) - ox) / unit, (oy - mercY(lat)) / unit];
    this.model = new THREE.Matrix4().makeTranslation(ox, oy, 0).scale(new THREE.Vector3(unit, -unit, unit));
    this.scene.add(this.ambient, this.sun);

    this.clouds = new THREE.Mesh(
      new THREE.PlaneGeometry(160_000, 160_000),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { time: { value: 0 }, dark: { value: 0 } },
        vertexShader: `
          varying vec2 at;
          void main() { at = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          uniform float time; uniform float dark; varying vec2 at;
          float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
          float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
          }
          void main() {
            vec2 p = (at - time * vec2(12.0, 5.0)) / 1700.0;
            float n = noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 19.0) * 0.15;
            gl_FragColor = vec4(0.1, 0.13, 0.2, dark * smoothstep(0.47, 0.68, n));
          }`,
      }),
    );
    // The far corner of the depth range, so vehicles stay in front of it.
    this.glare = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { at: { value: new THREE.Vector2() }, span: { value: 1 }, size: { value: 1 }, disc: { value: 0 }, stops: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) } },
        vertexShader: "void main() { gl_Position = vec4(position.xy, 0.9999, 1.0); }",
        fragmentShader: `
          uniform vec2 at; uniform float span; uniform float size; uniform float disc; uniform vec4 stops[4];
          void main() {
            float px = distance(gl_FragCoord.xy, at);
            float d = px / span;
            vec4 c = mix(stops[0], stops[1], smoothstep(0.0, 0.3, d));
            c = mix(c, stops[2], smoothstep(0.22, 0.68, d));
            c = mix(c, stops[3], smoothstep(0.55, 1.1, d));
            float halo = disc * 0.85 * exp(-max(0.0, px - size) / (size * 1.3));
            c = mix(c, vec4(1.0, 0.86, 0.52, 1.0), halo);
            c = mix(c, vec4(1.0, 0.97, 0.84, 1.0), disc * (1.0 - smoothstep(size - 1.5, size + 1.5, px)));
            // A trace of noise, or wide gradients show bands.
            float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
            gl_FragColor = vec4(c.rgb + grain / 160.0, c.a);
          }`,
      }),
    );
    this.glare.frustumCulled = false;
    this.glare.renderOrder = -3;
    this.glare.visible = false;
    this.scene.add(this.glare);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -2;
    this.clouds.visible = false;
    this.scene.add(this.clouds);
    this.setSky(null);

    this.mesh = new THREE.InstancedMesh(carGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_CARS);
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, this.tint.set("#ffffff"));
    this.scene.add(this.mesh);

    // Slightly larger cars, painted before any real one and without depth, so that all but a rim around the whole train gets covered.
    this.outline = new THREE.InstancedMesh(tubeGeometry(), new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false }), MAX_OUTLINES);
    this.outline.renderOrder = -1;
    this.outline.frustumCulled = false;
    this.outline.setColorAt(0, this.tint.set("#ffffff"));
    this.scene.add(this.outline);

    this.glow = new THREE.InstancedMesh(glowGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }), MAX_GLOWS);
    this.glow.frustumCulled = false;
    this.glow.setColorAt(0, this.tint.set("#ffffff"));
    this.scene.add(this.glow);

    this.atlas.width = this.atlas.height = CELLS * CELL * SHARP;
    const texture = new THREE.CanvasTexture(this.atlas);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    const spots = new THREE.BufferGeometry();
    spots.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_BULLETS * 3), 3));
    spots.setAttribute("look", new THREE.BufferAttribute(new Float32Array(MAX_BULLETS * 3), 3));
    spots.setAttribute("ahead", new THREE.BufferAttribute(new Float32Array(MAX_BULLETS * 2), 2));
    this.points = new THREE.Points(
      spots,
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: { atlas: { value: texture }, screen: { value: new THREE.Vector2(1, 1) } },
        vertexShader: `
          attribute vec3 look; attribute vec2 ahead; uniform vec2 screen; varying float cell; varying float opacity; varying vec2 up;
          void main() {
            cell = look.x; gl_PointSize = look.y; opacity = look.z; up = vec2(0.0, 1.0);
            mat4 toScreen = projectionMatrix * modelViewMatrix;
            gl_Position = toScreen * vec4(position, 1.0);
            if (ahead != vec2(0.0)) {
              // A spot a little further along says which way that is on the screen, however the map is turned.
              vec4 next = toScreen * vec4(position.xy + ahead * 20.0, position.z, 1.0);
              vec2 way = (next.xy / next.w - gl_Position.xy / gl_Position.w) * screen;
              if (length(way) > 0.0) up = normalize(way);
            }
          }`,
        fragmentShader: `
          uniform sampler2D atlas; varying float cell; varying float opacity; varying vec2 up;
          void main() {
            vec2 at = vec2(mod(cell, ${CELLS}.0), floor(cell / ${CELLS}.0));
            vec2 p = vec2(gl_PointCoord.x - 0.5, 0.5 - gl_PointCoord.y);
            vec2 spot = vec2(dot(p, vec2(up.y, -up.x)), -dot(p, up)) + 0.5;
            // Turned, its corners reach into the neighbouring badges.
            if (spot != clamp(spot, 0.0, 1.0)) discard;
            gl_FragColor = texture2D(atlas, (at + spot) / ${CELLS}.0);
            gl_FragColor.a *= opacity;
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.scene.add(this.points);

    this.ribbon = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { reach: { value: 4 }, right: { value: 0 }, from: { value: 0 }, to: { value: 0 }, time: { value: 0 }, wave: { value: 200 }, color: { value: new THREE.Color("#ffffff") } },
        vertexShader: `
          attribute vec2 side; attribute vec2 left; attribute float along; uniform float reach; uniform float right; varying float d;
          void main() { d = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy + side * reach - left * right, 0.4, 1.0); }`,
        // Pulses run from the vehicle towards the stop.
        fragmentShader: `
          uniform float from; uniform float to; uniform float time; uniform float wave; uniform vec3 color; varying float d;
          void main() {
            if (d < from || d > to) discard;
            float pulse = pow(fract((time * 0.5) - (d - from) / wave), 3.0);
            gl_FragColor = vec4(mix(color, vec3(1.0), pulse * 0.55), 0.6 + 0.4 * pulse);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.ribbon.frustumCulled = false;
    this.ribbon.renderOrder = -1;
    this.ribbon.visible = false;
    this.scene.add(this.ribbon);
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
    this.renderer.autoClear = false;
  }

  onRemove(): void {
    this.renderer?.dispose();
    this.renderer = null;
  }

  /** Lights vehicles from where the sun really is. They dim at night, but never so far that they get lost. */
  setSky(sky: Sky | null): void {
    this.sky = sky;
    this.glare.visible = !!sky && sky.glow.some((s) => s[3] > 0.01);
    sky?.glow.forEach((s, i) => (this.glare.material.uniforms.stops.value as THREE.Vector4[])[i].set(...s));
    this.glare.material.uniforms.disc.value = sky?.disc ?? 0;
    this.clouds.visible = !!sky?.shadows;
    this.clouds.material.uniforms.dark.value = 0.2 * (sky?.shadows ?? 0);
    if (!sky) {
      this.ambient.intensity = 2.9;
      this.sun.intensity = 1.9;
      this.sun.color.set(0xffffff);
      this.sun.position.set(-0.6, -0.8, 1.4);
      return;
    }
    const { azimuth, altitude, power, color } = sky.sun;
    const a = (azimuth * Math.PI) / 180;
    this.ambient.intensity = 2.2 + 0.7 * power;
    this.sun.intensity = 0.6 + 1.8 * power;
    this.sun.color.set(color);
    // Never lower than this, or roofs would go black.
    this.sun.position.set(Math.sin(a), Math.cos(a), Math.tan((Math.max(28, altitude) * Math.PI) / 180));
  }

  /** Puts the sun on the edge of the clear map, in its true direction however the map is turned. */
  private placeSun(map: MapLibreMap, sky: Sky): void {
    const { left, right, top, bottom } = this.clear();
    const turn = ((sky.sun.azimuth - map.getBearing()) * Math.PI) / 180;
    const x = Math.sin(turn);
    const y = -Math.cos(turn) * Math.cos((map.getPitch() * Math.PI) / 180);
    const [w, h] = [(right - left) / 2, (bottom - top) / 2];
    // Set, it sinks past the edge and leaves its glow.
    const out = Math.min(w / Math.max(1e-6, Math.abs(x)), h / Math.max(1e-6, Math.abs(y))) * (0.88 + 0.07 * Math.max(0, 1 - Math.max(-6, sky.sun.altitude)));
    const canvas = map.getCanvas();
    const k = canvas.width / canvas.clientWidth;
    const u = this.glare.material.uniforms;
    (u.at.value as THREE.Vector2).set((left + w + x * out) * k, canvas.height - (top + h + y * out) * k);
    u.span.value = 1.05 * Math.hypot(right - left, bottom - top) * k;
    u.size.value = Math.max(20, Math.min(w, h) * 0.13) * k;
  }

  setTrail(shape: ShapePoint[] | null, color: string): void {
    this.ribbon.visible = shape !== null;
    if (!shape) return;
    (this.ribbon.material.uniforms.color.value as THREE.Color).set(color);
    if (shape === this.ribbonShape) return;
    this.ribbonShape = shape;

    const pts = shape.map((p) => this.local(p[0], p[1]));
    const position: number[] = [];
    const side: number[] = [];
    const left: number[] = [];
    const along: number[] = [];
    const index: number[] = [];
    pts.forEach(([x, y], i) => {
      const [ax, ay] = pts[Math.max(0, i - 1)];
      const [bx, by] = pts[Math.min(pts.length - 1, i + 1)];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = -(by - ay) / len;
      const ny = (bx - ax) / len;
      position.push(x, y, 0, x, y, 0);
      side.push(nx, ny, -nx, -ny);
      left.push(nx, ny, nx, ny);
      along.push(shape[i][2], shape[i][2]);
      if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("side", new THREE.Float32BufferAttribute(side, 2));
    g.setAttribute("left", new THREE.Float32BufferAttribute(left, 2));
    g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
    g.setIndex(index);
    this.ribbon.geometry.dispose();
    this.ribbon.geometry = g;
  }

  /** The mesh for one kind of vehicle, built the first time one comes into view. */
  private modelMesh(piece: Piece): THREE.InstancedMesh {
    let mesh = this.models.get(piece);
    if (!mesh) {
      const g = pieceGeometry(piece);
      g.setAttribute("real", new THREE.InstancedBufferAttribute(new Float32Array(MAX_MODELS), 1));
      mesh = new THREE.InstancedMesh(g, this.paint, MAX_MODELS);
      mesh.frustumCulled = false;
      mesh.setColorAt(0, this.tint);
      mesh.count = 0;
      this.models.set(piece, mesh);
      this.scene.add(mesh);
    }
    return mesh;
  }

  /** Whether a spot is on screen or close to it. Modelled cars are too detailed to draw unseen. */
  private inView(x: number, y: number): boolean {
    const { x: u, y: v, w } = this.spot.set(x, y, 0, 1).applyMatrix4(this.camera.projectionMatrix);
    return w > 0 && Math.abs(u) < 2 * w && Math.abs(v) < 2 * w;
  }

  /** A badge's cell in the texture, drawn the first time it's needed. */
  private cell({ text, color, round, night, heading }: Bullet, pointer = false): Cell {
    const key = pointer ? `pointer ${color}` : `${text} ${color} ${round} ${night} ${heading !== undefined}`;
    const known = this.cells.get(key);
    if (known) return known;
    const at = this.drawn++ % (CELLS * CELLS);
    // Once every cell is taken, the oldest badge gives up its own.
    for (const old of this.cells.values()) if (old.at === at) this.cells.delete(old.key);
    const c = this.atlas.getContext("2d")!;
    c.font = round ? `700 36px ${this.numbers.line}` : `700 35px ${this.numbers.route}`;
    const wide = round || pointer ? 1 : Math.max(1, (c.measureText(text).width + 14) / CELL);
    c.save();
    c.setTransform(SHARP, 0, 0, SHARP, (at % CELLS) * CELL * SHARP, Math.floor(at / CELLS) * CELL * SHARP);
    c.clearRect(0, 0, CELL, CELL);
    c.translate(CELL / 2, CELL / 2);
    c.scale(1 / wide, 1 / wide);
    c.beginPath();
    if (pointer) {
      // A circle drawn out to a tip at the top, a little wider than the number's own circle.
      const r = (CELL / 2 - 3) / POINTER + 0.5;
      const tip = CELL / 2 - 4;
      const lean = Math.acos(r / tip);
      c.arc(0, 0, r, -Math.PI / 2 + lean, -Math.PI / 2 - lean);
      c.lineTo(0, -tip);
      c.closePath();
      c.lineJoin = "round";
    } else if (round) c.arc(0, 0, CELL / 2 - 3, 0, 2 * Math.PI);
    else c.roundRect((-CELL * wide) / 2 + 3, -20, CELL * wide - 6, 40, 8);
    c.fillStyle = night ? "#fff" : color;
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = night ? color : "rgb(20 23 28 / 0.75)";
    // On a pointed badge the outline runs around the point instead.
    if (pointer || heading === undefined) c.stroke();
    c.fillStyle = night ? color : ink(color);
    c.textAlign = "center";
    c.textBaseline = "middle";
    if (!pointer) c.fillText(text, 0, 2);
    c.restore();
    const cell = { key, at, wide };
    this.cells.set(key, cell);
    (this.points.material.uniforms.atlas.value as THREE.Texture).needsUpdate = true;
    return cell;
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || !this.map) return;
    this.onFrame();

    this.camera.projectionMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number> as number[]).multiply(this.model);

    let n = 0;
    let o = 0;
    for (const mesh of this.models.values()) mesh.count = 0;
    for (const c of this.cars) {
      const [x, y] = this.local(c.lon, c.lat);
      if (c.model && !this.inView(x, y)) continue;
      const model = c.model && this.modelMesh(c.model.piece);
      if (model ? model.count >= MAX_MODELS : n >= MAX_CARS) continue;
      this.dummy.position.set(x, y, 0);
      this.dummy.rotation.z = (-c.bearing * Math.PI) / 180;
      this.dummy.scale.set(c.width, c.length, c.height);
      this.dummy.updateMatrix();
      const mesh = model ?? this.mesh;
      const i = model ? model.count++ : n++;
      mesh.setMatrixAt(i, this.dummy.matrix);
      mesh.setColorAt(i, this.tint.set(c.color));
      if (c.model) (mesh.geometry.getAttribute("real") as THREE.InstancedBufferAttribute).setX(i, c.model.real);
      if (c.outline?.width && o < MAX_OUTLINES) {
        const { width, color } = c.outline;
        this.dummy.scale.set(c.width + 2 * width, c.length + 2 * width, c.height + width);
        this.dummy.updateMatrix();
        this.outline.setMatrixAt(o, this.dummy.matrix);
        this.outline.setColorAt(o++, this.tint.set(color));
      }
    }
    this.mesh.count = n;
    this.outline.count = o;
    send(this.outline.instanceMatrix, o);
    send(this.outline.instanceColor, o);
    for (const mesh of [this.mesh, ...this.models.values()]) {
      send(mesh.instanceMatrix, mesh.count);
      send(mesh.instanceColor, mesh.count);
      if (mesh !== this.mesh) send(mesh.geometry.getAttribute("real") as THREE.InstancedBufferAttribute, mesh.count);
    }

    const g = Math.min(this.glows.length, MAX_GLOWS);
    for (let i = 0; i < g; i++) {
      const c = this.glows[i];
      const [x, y] = this.local(c.lon, c.lat);
      this.dummy.position.set(x, y, 0.5);
      this.dummy.rotation.z = (-c.bearing * Math.PI) / 180;
      this.dummy.scale.set(c.width, c.length, 1);
      this.dummy.updateMatrix();
      this.glow.setMatrixAt(i, this.dummy.matrix);
      this.glow.setColorAt(i, this.tint.set(c.color));
    }
    this.glow.count = g;
    send(this.glow.instanceMatrix, g);
    send(this.glow.instanceColor, g);

    const position = this.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const look = this.points.geometry.getAttribute("look") as THREE.BufferAttribute;
    const ahead = this.points.geometry.getAttribute("ahead") as THREE.BufferAttribute;
    const canvas = this.map.getCanvas();
    (this.points.material.uniforms.screen.value as THREE.Vector2).set(canvas.width, canvas.height);
    let b = 0;
    for (const c of this.bullets) {
      const pointed = c.heading !== undefined;
      if (b + (pointed ? 2 : 1) > MAX_BULLETS) break;
      const [x, y] = this.local(c.lon, c.lat);
      // Unseen ones would crowd the seen ones out of the texture.
      if (!this.inView(x, y)) continue;
      const size = c.size * this.map.getPixelRatio();
      if (pointed) {
        const turn = (c.heading! * Math.PI) / 180;
        position.setXYZ(b, x, y, c.height);
        ahead.setXY(b, Math.sin(turn), Math.cos(turn));
        look.setXYZ(b++, this.cell(c, true).at, size * POINTER, c.opacity);
      }
      position.setXYZ(b, x, y, c.height);
      ahead.setXY(b, 0, 0);
      const { at, wide } = this.cell(c);
      look.setXYZ(b++, at, size * wide, c.opacity);
    }
    this.points.geometry.setDrawRange(0, b);
    for (const attribute of [position, look, ahead]) send(attribute, b);

    if (this.sky && this.glare.visible) this.placeSun(this.map, this.sky);
    if (this.clouds.visible) this.clouds.material.uniforms.time.value = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : (performance.now() / 1000) % 3600;

    const u = this.ribbon.material.uniforms;
    if (this.trail) {
      const mpp = metresPerPixel(this.map);
      u.from.value = this.trail.from;
      u.to.value = this.trail.to;
      u.right.value = this.trail.right;
      u.reach.value = Math.max(1.4, 3.5 * mpp);
      u.wave.value = Math.max(120, 220 * mpp);
      u.time.value = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : (performance.now() / 1000) % 1000;
    } else u.to.value = u.from.value = 0;

    this.renderer.resetState();
    // Drawn over the buildings on purpose: a hidden vehicle answers nothing.
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }
}

export function metresPerPixel(map: MapLibreMap, zoom = map.getZoom()): number {
  return (EARTH * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}
