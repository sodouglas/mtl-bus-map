import { Circle, Marker, Tooltip } from "react-leaflet";
import L from "leaflet";

const icon = L.divIcon({
  className: "user-location-leaflet-icon",
  html: '<div class="user-location-marker__dot"></div>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

interface Props {
  lat: number;
  lng: number;
  /** Accuracy radius in meters; drawn as a faint circle when small enough to be useful. */
  accuracy?: number;
}

export function UserLocationDot({ lat, lng, accuracy }: Props) {
  return (
    <>
      {accuracy !== undefined && accuracy >= 10 && accuracy <= 500 && (
        <Circle
          center={[lat, lng]}
          radius={accuracy}
          pathOptions={{
            color: "#3A86FF",
            fillColor: "#3A86FF",
            fillOpacity: 0.12,
            weight: 1,
            opacity: 0.4,
            interactive: false,
          }}
        />
      )}
      <Marker position={[lat, lng]} icon={icon} zIndexOffset={800}>
        <Tooltip direction="top" offset={[0, -8]} opacity={1} className="user-location-tooltip">
          Your location
        </Tooltip>
      </Marker>
    </>
  );
}
