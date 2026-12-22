/** Line badges drawn to an image, so station names on the map can carry them. */
import type { StyleImageMetadata } from "maplibre-gl";
import type { NetworkRoute } from "../../shared/liveTypes";

/** For bus and streetcar numbers: bold and condensed, as on stop poles. Lines keep Geist. TTC's own (Swiss 721) isn't free; this is close. */
export const NUMBERS = '"Roboto Condensed", "Geist Variable", system-ui, sans-serif';

/** Canvases don't wait for a font, so this must finish before the first number is drawn. */
export const numbersReady = () => document.fonts.load(`700 24px ${NUMBERS}`, "0").catch(() => []);

/** Black or white text, whichever reads better on a line's colour. */
export function ink(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 160 ? "#1b1b1b" : "#fff";
}

/**
 * The label of the chosen stop, without its text. Its middle stretches to fit the text, but can't shrink: it must
 * stay shorter than one line plus padding, or the text sits too low. The padding is uneven because
 * the map leaves more room above Geist's capitals than below them.
 */
export function pill(color: string): [ImageData, Partial<StyleImageMetadata>] {
  const [w, h] = [72, 48];
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w, h];
  const c = canvas.getContext("2d")!;
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(0, 0, w, h, h / 2);
  c.fill();
  return [c.getImageData(0, 0, w, h), { pixelRatio: 2, stretchX: [[34, 38]], stretchY: [[23, 25]], content: [22, 8, w - 22, h - 12] }];
}

/** Part of the way from one #rrggbb colour to another. */
export function mix(from: string, to: string, part: number): string {
  const at = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(at(from, i) + (at(to, i) - at(from, i)) * part).toString(16).padStart(2, "0")).join("")}`;
}

/** A row of round badges at twice their shown size (18 px, 3 px apart). */
export function badgeStrip(routes: NetworkRoute[]): ImageData {
  const size = 36;
  const step = size + 6;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, routes.length * step - 6);
  canvas.height = size;
  const c = canvas.getContext("2d")!;
  c.font = '700 24px "Geist Variable", system-ui, sans-serif';
  c.textAlign = "center";
  c.textBaseline = "middle";
  routes.forEach((r, i) => {
    const x = i * step + size / 2;
    c.fillStyle = r.color;
    c.beginPath();
    c.arc(x, size / 2, size / 2, 0, 2 * Math.PI);
    c.fill();
    c.fillStyle = ink(r.color);
    c.fillText(r.short, x, size / 2 + 2.2);
  });
  return c.getImageData(0, 0, canvas.width, canvas.height);
}
