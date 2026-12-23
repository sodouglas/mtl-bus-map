import L from "leaflet";

/** The middle of the part of the map that no panel covers, in viewport pixels. */
export function clearMiddle(panel: HTMLElement | null, small: boolean): L.Point {
  const [w, h] = [window.innerWidth, window.innerHeight];
  if (!panel) return L.point(w / 2, h / 2);
  if (window.matchMedia("(min-width: 768px)").matches) {
    // Folded, the panel is a small card in the corner that hides next to nothing.
    return L.point(small ? w / 2 : (panel.getBoundingClientRect().right + w) / 2, h / 2);
  }
  const top = document.querySelector(".top")?.getBoundingClientRect().bottom ?? 0;
  const bottom = document.querySelector(".dock")?.getBoundingClientRect().top ?? h;
  return L.point(w / 2, (top + bottom) / 2);
}

/** Moves the map so that `latlng` lands on `spot`. A change of zoom comes first, at once. */
export function showAt(map: L.Map, latlng: L.LatLngExpression, spot: L.Point, { zoom = map.getZoom(), animate = true } = {}): void {
  if (zoom !== map.getZoom()) map.setZoom(zoom, { animate: false });
  const offset = map.getSize().divideBy(2).subtract(spot);
  const centre = map.unproject(map.project(latlng, zoom).add(offset), zoom);
  map.panTo(centre, { animate, duration: 0.5, easeLinearity: 0.5 });
}
