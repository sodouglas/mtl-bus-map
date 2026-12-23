import { useEffect, useRef, useState } from "react";
import { TileLayer, useMap } from "react-leaflet";
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { maplibreGL } from "@maplibre/maplibre-gl-leaflet";
import { mapStyle } from "../live/mapStyle";
import type { Looks } from "../live/theme";

setWorkerUrl(workerUrl);

const drawsVectors = () => !!document.createElement("canvas").getContext("webgl2");

/** The live map's own grey map, flat, under this page's routes. Browsers without WebGL get OpenStreetMap's tiles. */
export function BaseMap({ theme, sky }: Pick<Looks, "theme" | "sky">) {
  const map = useMap();
  const [vectors] = useState(drawsVectors);
  const layer = useRef<ReturnType<typeof maplibreGL>>(null);

  useEffect(() => {
    if (!vectors) return;
    const added = maplibreGL({}).addTo(map);
    layer.current = added;
    return () => {
      added.remove();
      layer.current = null;
    };
  }, [map, vectors]);

  useEffect(() => {
    layer.current?.getMaplibreMap()?.setStyle(mapStyle(theme, sky));
  }, [map, theme, sky]);

  return vectors ? null : <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />;
}
