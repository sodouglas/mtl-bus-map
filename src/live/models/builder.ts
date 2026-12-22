/**
 * Draws a vehicle out of coloured triangles, in metres: x across, y forward, z up from the
 * ground. The result is scaled to 1×1×1, because the map stretches every vehicle to its size.
 */
import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type RGB = [number, number, number];
export type Point = [number, number];
type Spot = [number, number, number];
type Onto = (u: number, v: number) => Spot;
/** How far forward the front reaches at a point across and up. */
export type Front = (x: number, z: number) => number;
export type Lay = (shape: Point[], lift: number, color: RGB, step?: number) => void;

export const rgb = (hex: string): RGB => new THREE.Color(hex).toArray() as RGB;
export const GLASS = rgb("#14181d");
export const SCREEN = rgb("#37424c");
export const BLACK = rgb("#0c0d0f");
export const RED = rgb("#d8232a");
export const LIGHT = rgb("#f2f2f0");
const UNDER = rgb("#1d1c1b");
/** Brighter than white, so lamps still glow on the shaded side. */
export const AMBER: RGB = [2.2, 0.85, 0.08];
export const WHITE: RGB = [2.4, 2.4, 2.2];
export const TAIL: RGB = [1.7, 0.05, 0.05];

export interface Body {
  width: number;
  length: number;
  height: number;
  /** Bottom of the body, and where the straight sides end and the roof begins. */
  sill: number;
  eave: number;
  /** Space left at the back (and at the front of a middle car) for the dark joint between cars. */
  gap?: number;
}

export const rect = (u: number, v: number, w: number, h: number): Point[] => [[u - w / 2, v - h / 2], [u + w / 2, v - h / 2], [u + w / 2, v + h / 2], [u - w / 2, v + h / 2]];
export const mirror = (shape: Point[]): Point[] => shape.map(([x, z]) => [-x, z]);
/** A shape symmetrical about the middle, from its right half, listed bottom to top. */
export const whole = (half: Point[]): Point[] => [...half, ...mirror(half).reverse().filter(([x]) => x !== 0)];
export const disc = (u: number, v: number, r: number, n = 10): Point[] => Array.from({ length: n }, (_, i) => [u + r * Math.cos((2 * Math.PI * i) / n), v + r * Math.sin((2 * Math.PI * i) / n)]);

/** A rectangle with cut corners, which reads as rounded at any size the map shows. */
export function rounded(u: number, v: number, w: number, h: number, r = 0.12): Point[] {
  const [a, b, k] = [w / 2, h / 2, r * 0.3];
  return ([[a - r, -b], [a - k, -b + k], [a, -b + r], [a, b - r], [a - k, b - k], [a - r, b], [-a + r, b], [-a + k, b - k], [-a, b - r], [-a, -b + r], [-a + k, -b + k], [-a + r, -b]] as Point[]).map(([x, y]) => [u + x, v + y]);
}

export class Builder {
  readonly X: number;
  readonly Y: number;
  readonly gap: number;
  readonly body: Body;
  private readonly parts: THREE.BufferGeometry[] = [];

  constructor(body: Body) {
    this.body = body;
    this.X = body.width / 2;
    this.Y = body.length / 2;
    this.gap = body.gap ?? 0;
  }

  add(g: THREE.BufferGeometry, color: RGB | ((z: number) => RGB), crease = 0.6): void {
    const flat = toCreasedNormals(g.index ? g.toNonIndexed() : g, crease);
    flat.deleteAttribute("uv");
    const p = flat.getAttribute("position");
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) out.set(typeof color === "function" ? color(p.getZ(i)) : color, i * 3);
    flat.setAttribute("color", new THREE.BufferAttribute(out, 3));
    this.parts.push(flat);
  }

  box(w: number, l: number, h: number, x: number, y: number, z: number, color: RGB): void {
    this.add(new THREE.BoxGeometry(w, l, h).translate(x, y, z), color);
  }

  /** The same box on both sides. */
  pair(w: number, l: number, h: number, x: number, y: number, z: number, color: RGB): void {
    for (const s of [-1, 1]) this.box(w, l, h, s * x, y, z, color);
  }

  /** A flat shape, given as [along, up], stuck to both sides of the vehicle, or one: 1 is the right. */
  side(shape: Point[], lift: number, color: RGB, only?: 1 | -1): void {
    for (const s of only ? [only] : [-1, 1]) this.decal(shape, (y, z) => [s * (this.X + lift), y, z], s > 0, color, Infinity);
  }

  /** The vehicle's number, in the seven strokes of a digital clock, readable from both sides. */
  number(digits: string, y: number, z: number, color: RGB = RED): void {
    const strokes: [number, number, number, number][] = [[0, 0.13, 0.12, 0.035], [0.05, 0.065, 0.035, 0.13], [0.05, -0.065, 0.035, 0.13], [0, -0.13, 0.12, 0.035], [-0.05, -0.065, 0.035, 0.13], [-0.05, 0.065, 0.035, 0.13], [0, 0, 0.12, 0.035]];
    const lit = ["012345", "12", "01346", "01236", "1256", "02356", "023456", "012", "0123456", "012356"];
    for (const s of [-1, 1])
      [...digits].forEach((digit, i) => {
        for (const k of lit[+digit]) {
          const [u, v, w, h] = strokes[+k];
          this.decal(rect((i - (digits.length - 1) / 2) * 0.18 + u, v, w, h), (a, c) => [s * (this.X + 0.02), y + s * a, z + c], true, color, Infinity);
        }
      });
  }

  /** A strip lying across the roof, `reach` of the way down each side. */
  roof(y: number, length: number, reach: number, lift: number, color: RGB): void {
    const { eave, height } = this.body;
    const n = Math.max(2, Math.round(reach * 8));
    for (let i = 0; i < n; i++) {
      const [a, c] = [-reach + (2 * reach * i) / n, -reach + (2 * reach * (i + 1)) / n];
      this.decal([[a, y - length / 2], [c, y - length / 2], [c, y + length / 2], [a, y + length / 2]], (k, v) => [k * this.X, v, eave + (height - eave) * Math.sqrt(1 - k * k) + lift], true, color, Infinity);
    }
  }

  /** The TTC's red crest, reduced to its outline: a shield between two wings, edged in white. */
  crest(lay: Lay, u: number, v: number, k: number, lift: number): void {
    const outline: Point[] = [[-1, 0.32], [-0.36, 0.32], [-0.36, 0.52], [0.36, 0.52], [0.36, 0.32], [1, 0.32], [0.72, -0.04], [0.32, -0.04], [0, -0.55], [-0.32, -0.04], [-0.72, -0.04]];
    const at = (grow: number) => outline.map(([x, y]): Point => [u + x * k * grow, v + (y * grow + 0.03 * (grow - 1)) * k]);
    lay(at(1.22), lift, LIGHT);
    lay(at(1), lift + 0.012, RED);
  }

  /** Lays shapes, given as [across, up], on the front, or on a flat back. */
  face(front: Front, back = false): { one: Lay; both: Lay } {
    const one: Lay = (shape, lift, color, step = 0.3) => this.decal(shape, (x, z) => [x, back ? -this.Y - lift : front(x, z) + lift, z], back, color, step);
    return { one, both: (shape, ...rest) => [shape, mirror(shape)].forEach((s) => one(s, ...rest)) };
  }

  /** A flat shape laid on a surface. Large ones are split so they follow its curve. */
  private decal(shape: Point[], onto: Onto, ccw: boolean, color: RGB, step: number): void {
    const pts = shape.map(([u, v]) => new THREE.Vector2(u, v));
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const position: number[] = [];
    const put = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2): void => {
      const edges = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)];
      const long = Math.max(...edges);
      if (long > step) {
        const [p, q, r] = long === edges[0] ? [a, b, c] : long === edges[1] ? [b, c, a] : [c, a, b];
        const m = p.clone().lerp(q, 0.5);
        put(p, m, r);
        put(m, q, r);
      } else for (const p of ccw ? [a, b, c] : [c, b, a]) position.push(...onto(p.x, p.y));
    };
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(pts, [])) put(pts[a], pts[b], pts[c]);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    this.add(g, color);
  }

  /** Half the body's width at a height: straight sides under an elliptical roof. */
  private half = (z: number) => {
    const { eave, height } = this.body;
    return z <= eave ? this.X : this.X * Math.sqrt(Math.max(0, 1 - ((z - eave) / (height - eave)) ** 2));
  };

  /**
   * The body itself. `bands` paints it in horizontal stripes: each colour runs up to its height,
   * all the way round, and the last one covers the roof. A function shades it smoothly instead.
   */
  shell(paint: ((z: number) => RGB) | [number, RGB][], front: Front, columns: number[]): void {
    const { sill, eave, height } = this.body;
    const bands: [number, RGB | ((z: number) => RGB)][] = Array.isArray(paint) ? paint : [[height, paint]];
    const steps = [...[0.25, 0.5, 0.75, 1].map((k) => sill + k * (eave - sill)), ...[0.25, 0.5, 0.7, 0.86, 0.96, 1].map((k) => eave + k * (height - eave))];
    let low = sill;
    for (const [top, color] of bands) {
      this.hull([low, ...steps.filter((z) => z > low + 0.03 && z < top - 0.03), top], color, front, columns);
      low = top;
    }
  }

  private hull(levels: number[], color: RGB | ((z: number) => RGB), front: Front, columns: number[]): void {
    const rear = this.gap - this.Y;
    const position: number[] = [];
    const quad = (...p: Spot[]) => [0, 1, 2, 0, 2, 3].forEach((i) => position.push(...p[i]));
    for (let i = 1; i < levels.length; i++) {
      const [z0, z1] = [levels[i - 1], levels[i]];
      const [x0, x1] = [this.half(z0), this.half(z1)];
      for (const s of [-1, 1]) {
        const corners: Spot[] = [[s * x0, rear, z0], [s * x0, front(s * x0, z0), z0], [s * x1, front(s * x1, z1), z1], [s * x1, rear, z1]];
        quad(...(s > 0 ? corners : corners.reverse()));
      }
      for (let c = 1; c < columns.length; c++) {
        const [u, v] = [columns[c - 1], columns[c]];
        const at = (k: number, x: number, z: number): Spot => [k * x, front(k * x, z), z];
        quad(at(v, x0, z0), at(u, x0, z0), at(u, x1, z1), at(v, x1, z1));
        quad([u * x0, rear, z0], [v * x0, rear, z0], [v * x1, rear, z1], [u * x1, rear, z1]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    this.add(g, color, 0.5);
  }

  /** The dark folds between two cars. */
  joint(y: number, width = 0.92, top = this.body.eave + 0.15): void {
    const { sill } = this.body;
    this.box(this.body.width * width, 2 * this.gap + 0.02, top - sill, 0, y, (top + sill) / 2, BLACK);
  }

  /** Pairs of wheels at these places along the vehicle. */
  wheels(at: number[], r: number, across: number, color: RGB, wide = 0.14): void {
    for (const y of at) for (const s of [-1, 1]) this.add(new THREE.CylinderGeometry(r, r, wide, 12).rotateZ(Math.PI / 2).translate(s * across, y, r), color);
  }

  /** Everything else under the floor. */
  under(length: number, low: number, high: number, y = 0): void {
    this.box(this.body.width * 0.8, length, high - low, 0, y, (low + high) / 2, UNDER);
  }

  /** Scaled so the vehicle is one unit long, wide and high. */
  unit(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts)!;
    this.parts.forEach((p) => p.dispose());
    return g.scale(1 / this.body.width, 1 / this.body.length, 1 / this.body.height);
  }
}

/** Columns for a front that curves round, and for a flat one. */
export const CURVED = [-1, -0.9, -0.75, -0.55, -0.3, 0, 0.3, 0.55, 0.75, 0.9, 1];
export const FLAT = [-1, 0, 1];
