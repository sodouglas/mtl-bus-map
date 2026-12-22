/** The Nova LFS, the most common bus in both cities, in each one's paint. */
import type { BufferGeometry } from "three";
import { AMBER, BLACK, Builder, CURVED, GLASS, LIGHT, SCREEN, TAIL, WHITE, disc, rect, rgb, rounded, whole, type Front, type Lay } from "./builder";

const PAINT = { ttc: rgb("#c4202b"), stm: rgb("#1e9ae0") };
const SKIRT = rgb("#8f9499");
const RIM = rgb("#6d7176");

export function bus(agency: "ttc" | "stm"): BufferGeometry {
  const b = new Builder({ width: 2.6, length: 12.2, height: 3.15, sill: 0.32, eave: 2.72 });
  const main = PAINT[agency];
  const ttc = agency === "ttc";
  const nose: Front = (x, z) => b.Y - 0.05 - (z > 1.1 ? 0.2 * ((z - 1.1) / 1.6) ** 1.3 : 0) - 0.34 * Math.abs(x / b.X) ** 3.2;
  b.shell(ttc ? [[0.92, main], [1.22, LIGHT], [2.42, BLACK], [2.72, main], [b.body.height, LIGHT]] : [[0.62, SKIRT], [1.22, LIGHT], [2.42, BLACK], [b.body.height, LIGHT]], nose, CURVED);

  b.under(11, 0.22, 0.4);
  for (const y of [3.2, -3]) {
    b.side(disc(y, 0.52, 0.62, 14).map(([u, v]) => [u, Math.max(0.32, v)]), 0.014, BLACK);
    b.side(disc(y, 0.5, 0.48, 14), 0.03, rgb("#19191a"));
    b.side(disc(y, 0.5, 0.27, 12), 0.042, RIM);
  }
  // Doors on the right only: one ahead of the front wheels, one ahead of the back ones.
  for (const [y, w] of [[4.75, 1.25], [-1.35, 1.3]]) {
    b.side(rect(y, 1.42, w, 2.0), 0.016, BLACK, 1);
    for (const s of [-1, 1]) b.side(rounded(y + (s * w) / 4, 1.42, w / 2 - 0.12, 1.8, 0.06), 0.028, SCREEN, 1);
  }
  for (const y of [2.95, 1.45, -0.05]) b.side(rounded(y, 1.83, 1.38, 1.02, 0.08), 0.014, SCREEN, 1);
  for (const y of [2.95, 1.45, -0.05, -1.55, -3.05]) b.side(rounded(y, 1.83, 1.38, 1.02, 0.08), 0.014, SCREEN, -1);
  b.side(rounded(-3.05, 1.83, 1.38, 1.02, 0.08), 0.014, SCREEN, 1);
  b.side(rounded(4.6, 1.8, 1.5, 1.1, 0.1), 0.014, SCREEN, -1);

  const onSide: Lay = (shape, lift, color) => b.side(shape, lift, color);
  if (ttc) {
    // White trim round the red panels, and a red back end up to the roof.
    for (const y of [1.3, -0.4]) onSide(rect(y, 0.47, 1.5, 0.05), 0.014, LIGHT);
    onSide([[-6.1, 1.2], [-4.2, 1.2], [-4.2, 2.72], [-6.1, 2.72]], 0.012, main);
    b.crest(onSide, 4.1 - 1.7, 1.07, 0.17, 0.014);
    b.crest(onSide, -4.6, 1.07, 0.17, 0.014);
  } else {
    const edge = (z: number) => nose(b.X, z) + 0.01;
    // Blue at the front, running back along the roofline, and the green and yellow chevron behind.
    onSide([[3.85, 0.62], [edge(0.62), 0.62], [edge(1.22), 1.22], [3.85, 1.22]], 0.012, main);
    onSide([[5.35, 1.2], [edge(1.2), 1.2], [edge(2.72), 2.72], [5.35, 2.72]], 0.02, main);
    onSide([[1.6, 2.42], [edge(2.42), 2.42], [edge(2.72), 2.72], [2.4, 2.72]], 0.012, main);
    onSide(rect(-5.0, 1.52, 2.1, 1.8), 0.012, LIGHT);
    onSide([[-4.05, 0.7], [-3.95, 0.7], [-3.95, 2.42], [-4.4, 2.42], [-4.75, 1.55], [-4.4, 0.7]], 0.02, main);
    onSide([[-4.4, 0.7], [-4.75, 1.55], [-4.4, 2.42], [-4.85, 2.42], [-5.2, 1.55], [-4.85, 0.7]], 0.02, rgb("#35a84a"));
    onSide([[-4.85, 0.7], [-5.2, 1.55], [-4.85, 2.42], [-5.35, 2.42], [-5.7, 1.55], [-5.35, 0.7]], 0.02, rgb("#d6dc2b"));
  }
  // Roof covers: batteries in front, cooling at the back.
  b.box(1.9, 4.2, 0.24, 0, 1.2, b.body.height + 0.02, LIGHT);
  b.box(2.1, 2.2, 0.3, 0, -4.7, b.body.height - 0.02, ttc ? main : LIGHT);

  const { one, both } = b.face(nose);
  if (!ttc) one(whole([[0, 0.62], [b.X, 0.62], [b.X, 2.7], [1.0, 2.98], [0, 3.08]]), 0.01, main, 0.25);
  one(whole([[0, 1.14], [1.06, 1.18], [1.2, 1.34], [1.2, 2.62], [0.95, 2.88], [0, 2.94]]), 0.025, BLACK, 0.25);
  one(whole([[0, 1.24], [1.0, 1.28], [1.08, 1.4], [1.08, 2.42], [0, 2.46]]), 0.04, SCREEN);
  for (const x of [-0.78, -0.6, -0.3, -0.13, 0.04, 0.21, 0.38, 0.55]) one(rect(x, 2.67, 0.12, 0.17), 0.045, AMBER);
  if (ttc) both([[1.0, 0.55], [1.28, 0.55], [1.28, 1.12], [1.14, 1.12]], 0.02, main);
  else one(whole([[0, 0.62], [0.72, 0.62], [1.02, 1.1], [0, 1.12]]), 0.03, LIGHT);
  both(disc(1.0, 0.8, 0.1), 0.045, WHITE);
  one(whole([[0, 0.3], [1.28, 0.3], [1.28, 0.56], [0, 0.56]]), 0.07, BLACK);
  // The bike rack, folded up against the front.
  if (ttc) for (const z of [0.78, 0.96]) b.box(1.3, 0.05, 0.05, 0, b.Y + 0.16, z, RIM);
  b.pair(0.1, 0.12, 0.42, 1.38, 5.7, 1.95, BLACK);

  const rear = b.face(nose, true);
  if (ttc) rear.one(rect(0, 1.75, 2.56, 1.9), 0.01, main);
  rear.one(rounded(0, 2.05, 1.9, 0.7, 0.1), 0.02, GLASS);
  rear.one(rect(0, 1.1, 1.5, 0.7), 0.02, ttc ? rgb("#8f1a22") : SKIRT);
  rear.both(rect(1.1, 1.1, 0.14, 0.5), 0.03, TAIL);
  rear.one(rect(0, 0.45, 2.5, 0.22), 0.03, BLACK);
  return b.unit();
}
