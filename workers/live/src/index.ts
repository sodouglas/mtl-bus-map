/**
 * Cloudflare Worker for the live page. All visitors go through ONE Durable
 * Object, so TTC sees one client however many people are watching. (A plain
 * Worker cache is separate in every Cloudflare location, so it can't promise that.)
 */
import { TtcPoller, respond } from "../../../shared/ttcPoller.ts";

interface Stub {
  fetch(req: Request): Promise<Response>;
}
interface Env {
  LIVE: { idFromName(name: string): unknown; get(id: unknown): Stub };
  /** Comma-separated origins allowed to read the data. */
  ALLOWED_ORIGINS: string;
}

export class LiveFeed {
  private poller = new TtcPoller();

  async fetch(req: Request): Promise<Response> {
    const { status, body } = await respond(this.poller, new URL(req.url).pathname.replace(/^\/api\/ttc/, ""));
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (req.method !== "GET" || !pathname.startsWith("/api/ttc/")) return new Response("Not found", { status: 404 });

    const res = await env.LIVE.get(env.LIVE.idFromName("ttc")).fetch(req);
    const headers = new Headers(res.headers);
    headers.set("cache-control", res.ok ? "public, max-age=10" : "no-store");
    headers.set("vary", "Origin");
    const origin = req.headers.get("origin");
    if (origin && env.ALLOWED_ORIGINS.split(",").includes(origin)) headers.set("access-control-allow-origin", origin);
    return new Response(res.body, { status: res.status, headers });
  },
};
