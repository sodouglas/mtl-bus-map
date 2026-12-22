/**
 * Toronto's trams, modelled from photos and published sizes. Each is drawn in the sections the
 * real one bends at, with dark folds between them:
 *
 * - Flexity Outlook (streetcars): red and white, black window band.
 * - Flexity Freedom (Line 5): tall black screen and squared shoulders over a silver-white bumper.
 * - Citadis Spirit (Line 6): a longer, rounder black nose over a white chin.
 */
import type { BufferGeometry } from "three";
import { AMBER, BLACK, Builder, CURVED, FLAT, LIGHT, SCREEN, TAIL, WHITE, disc, rect, rgb, rounded, whole, type Body, type Front, type Lay } from "./builder";

const GREY = rgb("#8d9093");

function base(b: Builder, cab: boolean): void {
  b.under(b.body.length - (cab ? 2.4 : 0.8), 0.12, 0.4, cab ? -0.8 : 0);
  for (const y of cab ? [-b.Y] : [-b.Y, b.Y]) b.joint(y, 0.95, b.body.eave + 0.2);
}

/** Glass doors that reach the floor, and the panes between them. */
function openings(b: Builder, doors: number[], panes: [number, number][], low: number, high: number): void {
  for (const y of doors) {
    b.side(rect(y, (0.42 + high) / 2, 1.4, high - 0.42), 0.014, BLACK);
    for (const s of [-1, 1]) b.side(rounded(y + s * 0.34, (0.55 + high) / 2, 0.58, high - 0.7, 0.08), 0.026, SCREEN);
  }
  for (const [y, w] of panes) b.side(rounded(y, (low + high) / 2, w, high - low - 0.16, 0.08), 0.014, SCREEN);
}

export function outlook(cab: boolean): BufferGeometry {
  const b = new Builder({ width: 2.54, length: 6.04, height: 3.6, sill: 0.28, eave: 2.95, gap: 0.2 });
  const PAINT = rgb("#c8202c");
  const nose: Front = (x, z) => b.Y - 0.05 - (z > 1.2 ? 0.55 * ((z - 1.2) / 2.2) ** 1.5 : 0.1 * (1.2 - z)) - 0.42 * Math.abs(x / b.X) ** 2.8;
  b.shell([[0.86, PAINT], [1.3, LIGHT], [2.78, BLACK], [2.98, LIGHT], [b.body.height, PAINT]], cab ? nose : () => b.Y - b.gap, cab ? CURVED : FLAT);
  base(b, cab);
  openings(b, cab ? [-0.9] : [0], cab ? [[-2.2, 0.9], [0.75, 1.5]] : [[-1.75, 1.7], [1.75, 1.7]], 1.3, 2.78);
  b.box(1.5, 3.6, 0.22, 0, cab ? -0.8 : 0, b.body.height + 0.02, GREY);
  if (cab) {
    const { one, both } = b.face(nose);
    // The white line sweeps up behind the black screen.
    b.side([[1.55, 1.25], [1.95, 1.25], [2.3, 2.8], [2.3, 2.98], [1.95, 2.98]], 0.02, LIGHT);
    one(whole([[0, 1.14], [1.0, 1.16], [1.2, 1.32], [1.23, 2.95], [1.0, 3.22], [0, 3.28]]), 0.02, BLACK, 0.25);
    one(whole([[0, 1.5], [1.0, 1.52], [1.08, 1.7], [1.08, 2.8], [0, 2.86]]), 0.035, SCREEN);
    for (const x of [-0.42, -0.24, -0.02, 0.18, 0.38]) one(rect(x, 3.02, 0.13, 0.13), 0.04, AMBER);
    both(disc(0.95, 1.0, 0.08), 0.03, WHITE);
    both(disc(0.74, 1.0, 0.06), 0.03, AMBER);
    both(rounded(0.3, 0.99, 0.36, 0.06, 0.02), 0.03, WHITE);
  } else b.crest(((shape, lift, color) => b.side(shape, lift, color)) as Lay, 1.0, 1.08, 0.16, 0.02);
  return b.unit();
}

export function freedom(cab: boolean): BufferGeometry {
  const b = new Builder({ width: 2.65, length: 6.16, height: 3.6, sill: 0.25, eave: 3.05, gap: 0.2 });
  const SILVER = rgb("#d3d6d8");
  const nose: Front = (x, z) => b.Y - 0.05 - (z > 1.1 ? 0.6 * ((z - 1.1) / 2.4) ** 1.7 : 0.14 * (1.1 - z)) - 0.4 * Math.abs(x / b.X) ** 3;
  b.shell([[0.98, SILVER], [2.85, BLACK], [b.body.height, SILVER]], cab ? nose : () => b.Y - b.gap, cab ? CURVED : FLAT);
  base(b, cab);
  openings(b, cab ? [-1.0] : [0], cab ? [[-2.25, 0.9], [0.55, 1.3]] : [[-1.8, 1.7], [1.8, 1.7]], 0.98, 2.85);
  b.box(1.7, 4.2, 0.2, 0, cab ? -0.6 : 0, b.body.height, GREY);
  if (cab) {
    const { one, both } = b.face(nose);
    b.side(rounded(1.85, 2.05, 0.8, 1.35, 0.14), 0.014, SCREEN);
    one(whole([[0, 0.98], [1.32, 0.98], [1.32, 3.05], [1.15, 3.35], [0.7, 3.52], [0, 3.56]]), 0.02, BLACK, 0.25);
    one(whole([[0, 1.45], [1.05, 1.48], [1.12, 1.62], [1.12, 2.8], [0, 2.86]]), 0.035, SCREEN);
    for (const x of [-0.36, -0.18, 0, 0.18, 0.36]) one(rect(x, 3.0, 0.12, 0.12), 0.04, AMBER);
    both(disc(0.98, 1.17, 0.08), 0.035, WHITE);
    both(disc(0.78, 1.17, 0.07), 0.035, WHITE);
    both(disc(0.6, 1.17, 0.05), 0.035, AMBER);
  }
  return b.unit();
}

export function citadis(cab: boolean): BufferGeometry {
  const body: Body = { width: 2.65, length: 12.1, height: 3.6, sill: 0.25, eave: 3.0, gap: 0.22 };
  const b = new Builder(body);
  // Longer and rounder than the Flexity's: it narrows to a chin.
  const nose: Front = (x, z) => b.Y - 0.05 - (z > 0.9 ? 1.05 * ((z - 0.9) / 2.6) ** 1.8 : 0.3 * (0.9 - z)) - 0.85 * Math.abs(x / b.X) ** 2.4;
  b.shell([[1.12, LIGHT], [2.82, BLACK], [b.body.height, LIGHT]], cab ? nose : () => b.Y - b.gap, cab ? CURVED : FLAT);
  base(b, cab);
  const doors = cab ? [-4.2, 1.6] : [-3, 3];
  openings(b, doors, cab ? [[-1.3, 3.9], [3.0, 1.1]] : [[0, 4.2], [-4.75, 1.7], [4.75, 1.7]], 1.12, 2.82);
  // Dotted panels between the windows.
  for (const y of cab ? [-2.2, -0.4] : [-1.1, 1.1]) b.side(rect(y, 1.95, 0.5, 1.5), 0.026, GREY);
  for (const y of [-2.6, 1.6]) b.box(1.7, 3.4, 0.22, 0, y, b.body.height, GREY);
  if (cab) {
    const { one, both } = b.face(nose);
    b.side([[3.75, 1.3], [4.55, 1.3], [4.55, 2.2], [4.15, 2.75], [3.75, 2.75]], 0.026, SCREEN);
    b.crest(((shape, lift, color) => b.side(shape, lift, color)) as Lay, 4.2, 0.86, 0.17, 0.02);
    one(whole([[0, 0.84], [0.8, 0.86], [1.12, 1.0], [1.3, 1.3], [1.32, 3.0], [1.1, 3.32], [0.6, 3.52], [0, 3.56]]), 0.02, BLACK, 0.22);
    one(whole([[0, 1.4], [0.8, 1.44], [0.98, 1.6], [1.06, 2.8], [0.9, 3.05], [0, 3.12]]), 0.04, SCREEN, 0.25);
    for (const x of [-0.3, -0.1, 0.1, 0.3]) one(rect(x, 3.32, 0.12, 0.13), 0.035, LIGHT);
    both(disc(0.86, 1.12, 0.09), 0.04, WHITE);
    both(disc(0.64, 1.08, 0.07), 0.04, TAIL);
    one(disc(0, 1.08, 0.12, 12), 0.04, GREY);
    one(disc(0, 1.08, 0.07, 12), 0.05, BLACK);
  }
  return b.unit();
}

