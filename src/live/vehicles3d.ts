/** The Three.js half of the map: vehicles and the light trail to your stop. */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Mode, ShapePoint } from "../../shared/liveTypes";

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
}

const MAX_CARS = 6000;

/** One car, 1×1×1, facing +y. Vertex colours are tinted by each vehicle's colour. */
function carGeometry(): THREE.BufferGeometry {
  const part = (w: number, l: number, h: number, x: number, y: number, z: number, shade: number) => {
    const g = new THREE.BoxGeometry(w, l, h).toNonIndexed();
    g.translate(x, y, z);
    const n = g.getAttribute("position").count;
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
    return g;
  };
  return mergeGeometries([
    part(1, 0.97, 0.86, 0, 0, 0.5, 1),
    part(1.03, 0.9, 0.3, 0, 0, 0.62, 0.16), // side windows
    part(0.8, 0.985, 0.34, 0, 0, 0.6, 0.1), // windscreens
    part(0.94, 0.95, 0.06, 0, 0, 0.95, 1.5), // light roof, so it reads from above
    part(0.5, 0.5, 0.08, 0, 0, 1, 1.15), // roof unit
  ])!;
}

export class VehicleLayer implements CustomLayerInterface {
  readonly id = "vehicles-3d";
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  /** Called before each frame to refill `cars` and `trail`. */
  onFrame: () => void = () => undefined;
  cars: Car[] = [];
  trail: { from: number; to: number } | null = null;

  private renderer: THREE.WebGLRenderer | null = null;
  private map: MapLibreMap | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly mesh: THREE.InstancedMesh;
  private readonly ribbon: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private ribbonShape: ShapePoint[] | null = null;
  private readonly model: THREE.Matrix4;
  /** Metres east and north of the city centre: small numbers, so the GPU keeps its precision. */
  private readonly local: (lon: number, lat: number) => [number, number];
  private readonly dummy = new THREE.Object3D();
  private readonly tint = new THREE.Color();

  constructor([lon0, lat0]: [number, number]) {
    const unit = 1 / (EARTH * Math.cos((lat0 * Math.PI) / 180));
    const ox = mercX(lon0);
    const oy = mercY(lat0);
    this.local = (lon, lat) => [(mercX(lon) - ox) / unit, (oy - mercY(lat)) / unit];
    this.model = new THREE.Matrix4().makeTranslation(ox, oy, 0).scale(new THREE.Vector3(unit, -unit, unit));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb4b9c2, 2.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(-0.6, -0.8, 1.4);
    this.scene.add(sun);

    this.mesh = new THREE.InstancedMesh(carGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_CARS);
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, this.tint.set("#ffffff"));
    this.scene.add(this.mesh);

    this.ribbon = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        side: THREE.DoubleSide,
        uniforms: { reach: { value: 4 }, from: { value: 0 }, to: { value: 0 }, time: { value: 0 }, wave: { value: 200 }, color: { value: new THREE.Color("#ffffff") } },
        vertexShader: `
          attribute vec2 side; attribute float along; uniform float reach; varying float d;
          void main() { d = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy + side * reach, 0.4, 1.0); }`,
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

  setTrail(shape: ShapePoint[] | null, color: string): void {
    this.ribbon.visible = shape !== null;
    if (!shape) return;
    (this.ribbon.material.uniforms.color.value as THREE.Color).set(color);
    if (shape === this.ribbonShape) return;
    this.ribbonShape = shape;

    const pts = shape.map((p) => this.local(p[0], p[1]));
    const position: number[] = [];
    const side: number[] = [];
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
      along.push(shape[i][2], shape[i][2]);
      if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("side", new THREE.Float32BufferAttribute(side, 2));
    g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
    g.setIndex(index);
    this.ribbon.geometry.dispose();
    this.ribbon.geometry = g;
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || !this.map) return;
    this.onFrame();

    const n = Math.min(this.cars.length, MAX_CARS);
    for (let i = 0; i < n; i++) {
      const c = this.cars[i];
      const [x, y] = this.local(c.lon, c.lat);
      this.dummy.position.set(x, y, 0);
      this.dummy.rotation.z = (-c.bearing * Math.PI) / 180;
      this.dummy.scale.set(c.width, c.length, c.height);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.tint.set(c.color));
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    const u = this.ribbon.material.uniforms;
    if (this.trail) {
      const mpp = metresPerPixel(this.map);
      u.from.value = this.trail.from;
      u.to.value = this.trail.to;
      u.reach.value = Math.max(1.4, 3.5 * mpp);
      u.wave.value = Math.max(120, 220 * mpp);
      u.time.value = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : (performance.now() / 1000) % 1000;
    } else u.to.value = u.from.value = 0;

    this.camera.projectionMatrix.fromArray(options.defaultProjectionData.mainMatrix as ArrayLike<number> as number[]).multiply(this.model);
    this.renderer.resetState();
    // Drawn over the buildings on purpose: a hidden vehicle answers nothing.
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }
}

export function metresPerPixel(map: MapLibreMap): number {
  return (EARTH * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
}
