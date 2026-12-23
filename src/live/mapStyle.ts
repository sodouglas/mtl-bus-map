import type { StyleSpecification } from "maplibre-gl";
import type { Theme } from "./theme";
import regular from "@fontsource/geist/files/geist-latin-400-normal.woff2?url";
import regularExt from "@fontsource/geist/files/geist-latin-ext-400-normal.woff2?url";
import semibold from "@fontsource/geist/files/geist-latin-600-normal.woff2?url";
import semiboldExt from "@fontsource/geist/files/geist-latin-ext-600-normal.woff2?url";

/** The panels' font for the map's own lettering. The second file has the letters beyond French and English. */
const faces = (latin: string, ext: string) => [
  { url: new URL(ext, location.href).href, "unicode-range": ["U+0100-024F", "U+1E00-1EFF"] },
  { url: new URL(latin, location.href).href, "unicode-range": ["U+0000-00FF", "U+0152-0153", "U+2000-206F", "U+2122"] },
];

const COLORS: Record<Theme, Record<"ground" | "water" | "park" | "road" | "major" | "rail" | "building" | "text" | "halo", string>> = {
  dark: { ground: "#222222", water: "#171717", park: "#232a24", road: "#363636", major: "#444444", rail: "#3e3e3e", building: "#3a3a3a", text: "#a8a8a8", halo: "#222222" },
  light: { ground: "#e6e6e6", water: "#ccd4da", park: "#d6ded4", road: "#f7f7f7", major: "#ffffff", rail: "#cccccc", building: "#d2d2d2", text: "#5e5e5e", halo: "#ededed" },
};

/** Our own quiet style over OpenFreeMap's vector tiles, so vehicles carry the only strong colour. */
export function mapStyle(theme: Theme): StyleSpecification {
  const c = COLORS[theme];
  const width = (z12: number, z18: number) => ["interpolate", ["exponential", 1.6], ["zoom"], 10, z12 / 3, 12, z12, 18, z18] as never;
  const src = { source: "omt" } as const;
  const font = ["Geist Regular"];
  return {
    version: 8,
    // No `glyphs` address: the browser draws any letter Geist lacks.
    "font-faces": {
      "Geist Regular": faces(regular, regularExt),
      "Geist SemiBold": faces(semibold, semiboldExt),
    },
    sources: {
      omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    light: { anchor: "map", position: [1.3, 210, 40], intensity: 0.25, color: "#ffffff" },
    layers: [
      { id: "ground", type: "background", paint: { "background-color": c.ground } },
      { id: "park", type: "fill", ...src, "source-layer": "park", paint: { "fill-color": c.park } },
      { id: "wood", type: "fill", ...src, "source-layer": "landcover", filter: ["in", ["get", "class"], ["literal", ["wood", "grass"]]], paint: { "fill-color": c.park, "fill-opacity": 0.7 } },
      { id: "water", type: "fill", ...src, "source-layer": "water", paint: { "fill-color": c.water } },
      { id: "rail", type: "line", ...src, "source-layer": "transportation", minzoom: 12, filter: ["==", ["get", "class"], "rail"], paint: { "line-color": c.rail, "line-width": 1 } },
      { id: "road", type: "line", ...src, "source-layer": "transportation", minzoom: 12, filter: ["in", ["get", "class"], ["literal", ["minor", "service", "tertiary"]]], layout: { "line-cap": "round" }, paint: { "line-color": c.road, "line-width": width(0.6, 22) } },
      { id: "major", type: "line", ...src, "source-layer": "transportation", filter: ["in", ["get", "class"], ["literal", ["secondary", "primary", "trunk", "motorway"]]], layout: { "line-cap": "round" }, paint: { "line-color": c.major, "line-width": width(1.6, 34) } },
      {
        id: "buildings", type: "fill-extrusion", ...src, "source-layer": "building", minzoom: 14,
        paint: {
          "fill-extrusion-color": c.building,
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["coalesce", ["get", "render_height"], 6]],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          // More while riding along: see `setCamera` in scene.ts.
          "fill-extrusion-opacity": 0.25,
        },
      },
      { id: "street-names", type: "symbol", ...src, "source-layer": "transportation_name", minzoom: 14, filter: ["step", ["zoom"], ["in", ["get", "class"], ["literal", ["tertiary", "secondary", "primary", "trunk"]]], 16, true] as never, layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": font, "text-size": 11 }, paint: { "text-color": c.text, "text-halo-color": c.halo, "text-halo-width": 1.2 } },
      { id: "place-names", type: "symbol", ...src, "source-layer": "place", filter: ["in", ["get", "class"], ["literal", ["city", "town", "suburb", "neighbourhood", "quarter"]]], layout: { "text-field": ["get", "name"], "text-font": font, "text-size": ["match", ["get", "class"], "city", 15, "town", 13, 11], "text-letter-spacing": 0.04 }, paint: { "text-color": c.text, "text-halo-color": c.halo, "text-halo-width": 1.4 } },
    ],
  };
}
