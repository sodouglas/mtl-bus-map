import { Marker, Tooltip } from "react-leaflet";
import L from "leaflet";

const icon = L.divIcon({ className: "me", iconSize: [18, 18], iconAnchor: [9, 9] });

interface Props {
  lat: number;
  lng: number;
}

export function UserLocationDot({ lat, lng }: Props) {
  return (
    <Marker position={[lat, lng]} icon={icon} zIndexOffset={800}>
      <Tooltip direction="top" offset={[0, -10]} opacity={1} className="tag">Your location</Tooltip>
    </Marker>
  );
}
