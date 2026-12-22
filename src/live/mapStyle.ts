import type { StyleSpecification } from "maplibre-gl";

/** Our own quiet style over OpenFreeMap's vector tiles, so vehicles carry the colour. */
export function mapStyle(dark: boolean): StyleSpecification {
  const c = dark
    ? { ground: "#1b1e23", water: "#10161d", park: "#1e2723", road: "#2b3037", major: "#363c45", rail: "#3b414a", building: "#2c3139", text: "#9aa3af", halo: "#1b1e23" }
    : { ground: "#eceae4", water: "#c9d6dc", park: "#dce3d3", road: "#ffffff", major: "#ffffff", rail: "#cfcbc2", building: "#f8f7f4", text: "#5f6570", halo: "#f3f1ec" };
  const width = (z12: number, z18: number) => ["interpolate", ["exponential", 1.6], ["zoom"], 10, z12 / 3, 12, z12, 18, z18] as never;
  const src = { source: "omt" } as const;
  const font = ["Noto Sans Regular"];
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    light: { anchor: "map", position: [1.3, 210, 40], intensity: dark ? 0.25 : 0.35, color: "#ffffff" },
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
          "fill-extrusion-opacity": 0.55,
        },
      },
      { id: "street-names", type: "symbol", ...src, "source-layer": "transportation_name", minzoom: 14, layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": font, "text-size": 11 }, paint: { "text-color": c.text, "text-halo-color": c.halo, "text-halo-width": 1.2 } },
      { id: "place-names", type: "symbol", ...src, "source-layer": "place", filter: ["in", ["get", "class"], ["literal", ["city", "town", "suburb", "neighbourhood", "quarter"]]], layout: { "text-field": ["get", "name"], "text-font": font, "text-size": ["match", ["get", "class"], "city", 15, "town", 13, 11], "text-letter-spacing": 0.04 }, paint: { "text-color": c.text, "text-halo-color": c.halo, "text-halo-width": 1.4 } },
    ],
  };
}
