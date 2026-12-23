import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "@fontsource-variable/geist";
import "@fontsource/roboto-condensed/latin-700.css";
// The live map's look, tokens and components. App.css adds only what this page has of its own.
import "./live/live.css";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
