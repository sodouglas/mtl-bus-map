import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { TtcPoller, respond } from "./shared/ttcPoller.ts";

/** Serves /api/ttc/* in dev and preview with the same poller the Worker uses. */
function liveApi(): Plugin {
  const poller = new TtcPoller();
  type Server = { middlewares: { use(path: string, fn: (req: { url?: string }, res: import("node:http").ServerResponse) => void): void } };
  const mount = (server: Server) => {
    server.middlewares.use("/api/ttc", (req, res) => {
      void respond(poller, (req.url ?? "").split("?")[0]).then(({ status, body }) => {
        res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(body);
      });
    });
  };
  return { name: "live-api", configureServer: mount, configurePreviewServer: mount };
}

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), liveApi()],
  base: process.env.VITE_BASE_PATH ?? "/",
  // MapLibre's worker is an ES module that shares a chunk with the main bundle.
  worker: { format: "es" },
  build: { rolldownOptions: { input: { main: page("index.html"), live: page("live.html") } } },
});
