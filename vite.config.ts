import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { AGENCIES, Poller, respond } from "./shared/poller.ts";

/** Serves /api/<agency>/* in dev and preview with the same poller the Worker uses. */
function liveApi(): Plugin {
  const keys = { STM_API_KEY: process.env.STM_API_KEY, EXO_API_KEY: process.env.EXO_API_KEY, TRANSLINK_API_KEY: process.env.TRANSLINK_API_KEY };
  const pollers = Object.fromEntries(Object.entries(AGENCIES).map(([id, agency]) => [`/api/${id}`, new Poller(agency(keys))]));
  type Server = { middlewares: { use(path: string, fn: (req: { url?: string }, res: import("node:http").ServerResponse) => void): void } };
  const mount = (server: Server) => {
    for (const [path, poller] of Object.entries(pollers)) {
      server.middlewares.use(path, (req, res) => {
        void respond(poller, (req.url ?? "").split("?")[0]).then(({ status, body }) => {
          res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(body);
        });
      });
    }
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
  build: { rolldownOptions: { input: { live: page("index.html"), map: page("map.html"), moved: page("live.html") } } },
});
