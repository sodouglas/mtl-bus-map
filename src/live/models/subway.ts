/**
 * Toronto's two subway trains, modelled from photos and published sizes:
 *
 * - Toronto Rocket (Lines 1 and 4): raked black windscreen in a silver frame, plain steel sides,
 *   and one open gangway, so the train looks like a single long tube.
 * - T-1 (Line 2): flat faceted front with a door in the middle, ribbed steel sides, and cars in
 *   pairs with a cab at each outer end, so cabs also face each other mid-train.
 */
import type { BufferGeometry } from "three";
import { AMBER, BLACK, Builder, CURVED, FLAT, GLASS, SCREEN, WHITE, disc, rect, rgb, rounded, whole, type Body, type Front, type Lay, type Point, type RGB } from "./builder";

const BODY: Body = { width: 3.137, length: 23, height: 3.645, sill: 0.85, eave: 2.95, gap: 0.32 };
const { gap: GAP = 0, length } = BODY;
const X = BODY.width / 2;
const Y = length / 2;
const SEAM = rgb("#4b4f54");
const RUST = rgb("#4a3a2e");
const YELLOW = rgb("#e8c21c");
const STEEL = { rocket: rgb("#a3a7ac"), t1: rgb("#bcbcb7") };
const DOOR = { rocket: rgb("#92969b"), t1: rgb("#a3a39f") };

/** Brushed steel reflects the ground low down and the sky higher up. */
const steel = (c: RGB) => (z: number) => c.map((v) => v * (0.72 + 0.28 * Math.min(1, (z - BODY.sill) / 1.7))) as RGB;

function running(b: Builder): void {
  b.under(length - 2.4, 0.5, 0.95);
  b.wheels([-8.65, -6.55, 6.55, 8.65], 0.42, 1.0, RUST);
}

/** Four double doors a side, on both trains. */
const DOORS = [-8.1, -2.75, 2.75, 8.1];

function doors(b: Builder, kind: "rocket" | "t1", at: number[]): void {
  const window = kind === "rocket" ? { w: 0.44, h: 0.95, z: 2.2, r: 0.16 } : { w: 0.42, h: 0.75, z: 2.3, r: 0.1 };
  for (const y of at) {
    b.side(rect(y, 1.98, 1.72, 1.98), 0.012, SEAM);
    for (const s of [-1, 1]) {
      b.side(rect(y + s * 0.4, 1.98, 0.74, 1.9), 0.024, DOOR[kind]);
      b.side(rounded(y + s * 0.4, window.z, window.w, window.h, window.r), 0.036, GLASS);
    }
  }
}

export function rocket(cab: boolean): BufferGeometry {
  const b = new Builder(BODY);
  const onSide: Lay = (shape, lift, color) => b.side(shape, lift, color);
  // The nose leans back from the bumper to the roof and wraps round the corners.
  const lean = (z: number) => 0.1 + (z > 1.5 ? 0.42 * ((z - 1.5) / 1.5) ** 1.7 : 0.03 * (1.5 - z));
  const nose: Front = (x, z) => Y - lean(z) - 0.42 * Math.abs(x / X) ** 2.6;
  const front = cab ? nose : () => Y - GAP;
  b.shell(steel(STEEL.rocket), front, cab ? CURVED : FLAT);
  running(b);

  const at = cab ? [-8.1, -2.75, 2.6, 7.9] : DOORS;
  doors(b, "rocket", at);
  for (let i = 1; i < 4; i++) {
    const y = (at[i - 1] + at[i]) / 2;
    b.side(rounded(y, 2.25, 2.15, 1.02, 0.2), 0.012, SEAM);
    b.side(rounded(y, 2.25, 2.05, 0.92, 0.18), 0.024, GLASS);
    // The crest sits beside the windows; fleet numbers by the end doors.
    b.crest(onSide, y + 1.45, 2.05, 0.22, 0.02);
  }
  for (const y of [at[0] - 1.45, at[3] + 1.35]) b.number("5416", y, 2.28);
  // The folded gangway between cars, slightly narrower than the body.
  for (const y of cab ? [-Y] : [-Y, Y]) b.joint(y);
  // The roof is a darker, weathered grey, with long equipment covers.
  b.roof(cab ? -0.7 : 0, cab ? 20.6 : 22, 0.72, 0.02, rgb("#8b8a88"));
  for (const y of [-6.2, 4.6]) b.roof(y, 6.4, 0.5, 0.06, rgb("#a4a6a8"));

  if (cab) {
    const { one: face, both } = b.face(nose);
    // The black mask: full width at the roof, narrowing to a smile above the crest.
    const edge: Point[] = [[0, 1.62], [0.5, 1.64], [0.85, 1.72], [1.12, 1.88], [1.28, 2.1], [1.36, 2.4], [1.38, 2.75], [1.36, 3], [1.24, 3.22], [1.0, 3.42], [0.6, 3.56], [0, 3.6]];
    face(whole(edge), 0.02, BLACK, 0.22);
    // Windscreens either side of the emergency door.
    both([[0.42, 1.86], [0.8, 1.9], [1.04, 2.04], [1.18, 2.3], [1.22, 2.82], [0.42, 2.86]], 0.04, SCREEN);
    face(rounded(0, 2.35, 0.56, 1.0, 0.08), 0.04, SCREEN);
    both(rect(0.36, 2.25, 0.03, 1.9), 0.05, rgb("#6d7276"));
    // Destination sign, then lights at the top and bottom corners.
    face(rect(0, 3.16, 0.78, 0.24), 0.045, rgb("#1c1206"));
    for (const [x, w] of [[-0.27, 0.07], [-0.12, 0.13], [0.04, 0.13], [0.2, 0.13]]) face(rect(x, 3.16, w, 0.13), 0.06, AMBER);
    both(rounded(0.78, 3.14, 0.42, 0.16, 0.06), 0.045, rgb("#39424c"));
    both(disc(0.74, 3.14, 0.07), 0.06, WHITE);
    both([[0.72, 1.12], [1.45, 1.12], [1.45, 1.52], [1.3, 1.5], [0.9, 1.34]], 0.02, BLACK);
    both(disc(1.22, 1.29, 0.11), 0.04, WHITE);
    both(disc(0.98, 1.23, 0.07), 0.04, AMBER);
    b.crest(face, 0, 1.4, 0.3, 0.03);
    face(rect(0, 1.0, 2.5, 0.16), 0.03, BLACK);
    face(rect(0, 1.02, 0.95, 0.07), 0.045, YELLOW);
    // The driver's door, with its tall window.
    b.side(rect(10.1, 2.0, 0.86, 1.9), 0.012, SEAM);
    b.side(rect(10.1, 2.0, 0.8, 1.84), 0.024, STEEL.rocket);
    b.side(rounded(10.1, 2.32, 0.5, 0.95, 0.14), 0.036, GLASS);
  }
  return b.unit();
}

export function t1(): BufferGeometry {
  const b = new Builder(BODY);
  const onSide: Lay = (shape, lift, color) => b.side(shape, lift, color);
  // Three flat panels: the middle one upright, the outer two angled back. The roof rounds over.
  const front: Front = (x, z) => Y - 0.05 - Math.max(0, Math.abs(x) - 0.5) * 0.3 - (z > 3.2 ? (z - 3.2) * 0.45 : 0);
  b.shell(steel(STEEL.t1), front, [-1, -0.5 / X, 0.5 / X, 1]);
  running(b);

  // The cab takes the front corner, so the doors sit slightly further back.
  const at = [-8.4, -3.1, 2.2, 7.5];
  doors(b, "t1", at);
  for (let i = 1; i < 4; i++) {
    const y = (at[i - 1] + at[i]) / 2;
    for (const s of [-0.78, 0.78]) {
      b.side(rounded(y + s, 2.32, 1.3, 0.82, 0.1), 0.012, SEAM);
      b.side(rounded(y + s, 2.32, 1.2, 0.72, 0.1), 0.024, GLASS);
    }
    b.crest(onSide, y - 1.63, 2.32, 0.15, 0.02);
  }
  b.side(rounded(10.1, 2.32, 1.15, 0.9, 0.08), 0.012, SEAM);
  b.side(rounded(10.1, 2.32, 1.05, 0.8, 0.08), 0.024, GLASS);
  b.side(rounded(-10.4, 2.32, 0.8, 0.72, 0.08), 0.024, GLASS);
  b.number("5134", 8.96, 2.35);
  // Ribbed steel below the windows, between the doors.
  const spans: Point[] = [[-Y + GAP, at[0] - 0.9], [at[0] + 0.9, at[1] - 0.9], [at[1] + 0.9, at[2] - 0.9], [at[2] + 0.9, at[3] - 0.9], [at[3] + 0.9, Y - 0.5]];
  for (const [from, to] of spans) for (let z = 1.02; z < 1.8; z += 0.24) b.side(rect((from + to) / 2, z, to - from, 0.08), 0.012, rgb("#85857f"));
  // Raised hoops across the roof.
  for (let y = -8.8; y < 9; y += 4.4) b.roof(y, 0.45, 0.86, 0.03, rgb("#a2a29d"));
  // The dark passage where two cars meet.
  b.box(1.3, 2 * GAP + 0.02, 2.2, 0, -Y, 2.0, BLACK);

  const { one: face, both } = b.face(front);
  // The end door, its window, and the chains across it.
  face(rect(0, 1.98, 0.84, 1.98), 0.02, BLACK);
  face(rect(0, 1.98, 0.7, 1.9), 0.035, DOOR.t1);
  face(rounded(0, 2.42, 0.42, 0.72, 0.08), 0.05, GLASS);
  for (const z of [1.35, 1.65, 1.95]) face([[-0.4, z + 0.06], [0, z - 0.06], [0.4, z + 0.06], [0.4, z + 0.11], [0, z - 0.01], [-0.4, z + 0.11]], 0.07, BLACK);
  // Cab windows in their rubber frames.
  both(rounded(1.0, 2.36, 0.82, 0.96, 0.16), 0.02, BLACK);
  both(rounded(1.0, 2.36, 0.7, 0.84, 0.14), 0.035, SCREEN);
  // Rollsign with white lettering, between two pairs of marker lights.
  face(rect(0, 3.13, 0.92, 0.26), 0.02, BLACK);
  for (const x of [-0.3, -0.18, -0.06, 0.06, 0.18, 0.3]) face(rect(x, 3.13, 0.07, 0.13), 0.035, rgb("#f4f4ec"));
  both(rect(0.87, 3.12, 0.44, 0.2), 0.02, rgb("#3a3b3c"));
  both(disc(0.77, 3.12, 0.075), 0.035, WHITE);
  both(disc(0.98, 3.12, 0.075), 0.035, BLACK);
  // Headlights low on the corners, behind the folding gates that keep people out of the gap.
  both(disc(1.18, 1.12, 0.11), 0.03, WHITE);
  for (const s of [-1, 1]) {
    for (const z of [1.36, 1.56, 1.76]) b.box(0.62, 0.1, 0.07, s * 1.2, Y - 0.12, z, rgb("#8d8f8f"));
    for (const x of [0.95, 1.42]) b.box(0.07, 0.12, 0.6, s * x, Y - 0.1, 1.55, rgb("#77797a"));
  }
  b.box(1.5, 0.3, 0.1, 0, Y - 0.02, 0.92, BLACK);
  return b.unit();
}

