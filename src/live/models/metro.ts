/**
 * Montréal's two metro trains, modelled from photos and published sizes:
 *
 * - Azur (Orange and Green): black screen in a silver U, a bar of light under it, three wide doors.
 * - MR-73 (Blue and Yellow): 1970s blue with a white belt, one big upright windscreen, headlights
 *   stacked at the corners, four narrower doors.
 */
import type { BufferGeometry } from "three";
import { AMBER, BLACK, Builder, CURVED, FLAT, GLASS, LIGHT, SCREEN, TAIL, WHITE, disc, rect, rgb, rounded, whole, type Front, type Point } from "./builder";

const TYRE = rgb("#1b1b1c");

/** Both run on rubber tyres, two axles near each end. */
function running(b: Builder): void {
  b.under(b.body.length - 1.6, 0.45, 0.95);
  b.wheels([-6.6, -4.7, 4.7, 6.6], 0.48, 1.02, TYRE, 0.26);
}

export function azur(cab: boolean): BufferGeometry {
  const b = new Builder({ width: 2.514, length: 17, height: 3.65, sill: 0.8, eave: 2.95, gap: 0.24 });
  const BLUE = rgb("#1c5aa6");
  const SILVER = rgb("#a9adb2");
  const DARK = rgb("#16191d");
  const nose: Front = (x, z) => b.Y - 0.08 - (z > 1.5 ? 0.3 * ((z - 1.5) / 1.6) ** 1.6 : 0.12 * (1.5 - z)) - 0.32 * Math.abs(x / b.X) ** 2.8;
  b.shell([[1.52, BLUE], [1.64, LIGHT], [2.78, DARK], [3.02, BLUE], [b.body.height, rgb("#2b2f34")]], cab ? nose : () => b.Y - b.gap, cab ? CURVED : FLAT);
  running(b);
  const doors = cab ? [-5.6, -0.4, 4.6] : [-5.4, 0, 5.4];
  for (const y of doors) {
    b.side(rect(y, 1.9, 1.7, 2.0), 0.012, BLACK);
    for (const s of [-1, 1]) {
      b.side(rect(y + s * 0.41, 1.22, 0.76, 0.64), 0.024, BLUE);
      b.side(rounded(y + s * 0.41, 2.25, 0.6, 1.1, 0.1), 0.024, SCREEN);
    }
  }
  for (const [y, w] of cab ? [[-3, 2.9], [2.1, 2.7], [-7.4, 1.2]] : [[-2.7, 3.1], [2.7, 3.1], [-7.3, 1.3], [7.3, 1.3]]) b.side(rounded(y, 2.2, w, 0.9, 0.1), 0.02, SCREEN);
  for (const y of cab ? [-b.Y] : [-b.Y, b.Y]) b.joint(y);

  if (cab) {
    const { one, both } = b.face(nose);
    // The silver U: wide at the bottom, thin up the sides.
    b.side([[6.9, 0.8], ...[0.8, 1.5, 2.1, 2.95].map((z): Point => [nose(b.X, z) + 0.01, z]), [7.35, 2.95], [6.9, 1.7]], 0.012, SILVER);
    b.side(rounded(7.45, 2.25, 0.55, 0.95, 0.12), 0.024, GLASS);
    one(whole([[0, 0.8], [b.X, 0.8], [b.X, 2.95], [1.0, 3.3], [0.6, 3.5], [0, 3.55]]), 0.012, SILVER, 0.25);
    one(whole([[0, 1.5], [0.6, 1.52], [0.86, 1.62], [1.02, 1.95], [1.1, 2.6], [1.08, 3.0], [0.9, 3.28], [0.55, 3.46], [0, 3.5]]), 0.03, BLACK, 0.25);
    one(whole([[0, 1.95], [0.82, 1.98], [0.96, 2.2], [1.0, 2.86], [0, 2.94]]), 0.045, SCREEN);
    one(rounded(0, 1.7, 1.05, 0.1, 0.04), 0.05, WHITE);
    both(rect(0.42, 3.12, 0.5, 0.1), 0.045, AMBER);
    one(rounded(0, 1.08, 1.0, 0.32, 0.1), 0.03, BLACK);
    one(rect(0, 1.08, 0.42, 0.16), 0.045, rgb("#6b6f73"));
  }
  return b.unit();
}

export function mr73(cab: boolean): BufferGeometry {
  const b = new Builder({ width: 2.5, length: 17, height: 3.6, sill: 0.8, eave: 2.85, gap: 0.24 });
  const BLUE = rgb("#3d7fb6");
  const BELT = rgb("#dfe0da");
  // Almost upright, tucked in below the belt.
  const nose: Front = (x, z) => b.Y - 0.05 - (z > 1.7 ? 0.1 * (z - 1.7) : z < 1.25 ? 0.5 * (1.25 - z) : 0) - 0.14 * Math.abs(x / b.X) ** 4;
  b.shell([[1.28, BLUE], [1.62, BELT], [2.95, BLUE], [b.body.height, rgb("#336d9d")]], cab ? nose : () => b.Y - b.gap, cab ? CURVED : FLAT);
  running(b);
  const doors = cab ? [-6.6, -2.7, 1.2, 5.1] : [-6.15, -2.05, 2.05, 6.15];
  for (const y of doors) {
    b.side(rect(y, 1.88, 1.4, 1.95), 0.012, rgb("#1c3a54"));
    for (const s of [-1, 1]) {
      b.side(rect(y + s * 0.33, 1.88, 0.62, 1.9), 0.024, rgb("#4a8cc2"));
      b.side(rounded(y + s * 0.33, 2.28, 0.42, 0.85, 0.08), 0.036, GLASS);
    }
  }
  for (let i = 1; i < 4; i++) b.side(rounded((doors[i - 1] + doors[i]) / 2, 2.28, 1.95, 0.85, 0.12), 0.012, GLASS);
  for (const y of cab ? [-b.Y] : [-b.Y, b.Y]) b.joint(y, 0.7);

  if (cab) {
    const { one, both } = b.face(nose);
    const screen: Point[] = [[0, 1.7], [1.06, 1.7], [1.13, 1.8], [1.1, 2.8], [0.95, 3.12], [0.6, 3.34], [0, 3.42]];
    one(whole(screen), 0.02, BLACK, 0.25);
    one(whole(screen.map(([x, z]): Point => [x * 0.94, 1.76 + (z - 1.7) * 0.94])), 0.035, SCREEN, 0.25);
    one(rect(-0.1, 3.14, 0.9, 0.18), 0.05, rgb("#58b368"));
    for (const x of [-0.4, -0.25, -0.1, 0.05, 0.2]) one(rect(x, 3.14, 0.08, 0.1), 0.06, BLACK);
    both(rounded(0.98, 1.38, 0.3, 0.56, 0.05), 0.03, BLACK);
    both(disc(0.98, 1.5, 0.095), 0.045, WHITE);
    both(disc(0.98, 1.25, 0.08), 0.045, TAIL);
    one(rect(0, 0.95, 0.8, 0.2), 0.12, BLACK);
    b.side(rect(7.35, 1.88, 0.7, 1.9), 0.012, rgb("#356f9f"));
    b.side(rounded(7.35, 2.28, 0.4, 0.95, 0.12), 0.024, GLASS);
  }
  return b.unit();
}

