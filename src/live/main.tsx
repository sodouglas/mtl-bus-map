import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "maplibre-gl/dist/maplibre-gl.css";
import "@fontsource-variable/geist";
import "@fontsource/roboto-condensed/latin-700.css";
import "./live.css";
import { LiveApp } from "./LiveApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LiveApp />
  </StrictMode>,
);
