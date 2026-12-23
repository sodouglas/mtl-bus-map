/**
 * Cloudflare Worker for the live page. All visitors go through ONE Durable
 * Object per agency, so it sees one client however many people are watching. (A plain
 * Worker cache is separate in every Cloudflare location, so it can't promise that.)
 */
import { AGENCIES, Poller, respond, type Keys } from "../../../shared/poller.ts";

interface Stub {
  fetch(req: Request): Promise<Response>;
}
interface Env extends Keys {
  LIVE: { idFromName(name: string): unknown; get(id: unknown): Stub };
  /** Comma-separated origins allowed to read the data. */
  ALLOWED_ORIGINS: string;
}

const PATH = new RegExp(`^/api/(${Object.keys(AGENCIES).join("|")})(/.*)$`);

export class LiveFeed {
  private readonly env: Env;
  private poller: Poller | null = null;

  constructor(_state: unknown, env: Env) {
    this.env = env;
  }

  async fetch(req: Request): Promise<Response> {
    const [, agency, path] = PATH.exec(new URL(req.url).pathname)!;
    // Each object only ever serves one agency.
    this.poller ??= new Poller(AGENCIES[agency as keyof typeof AGENCIES](this.env));
    const { status, body } = await respond(this.poller, path);
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const agency = PATH.exec(new URL(req.url).pathname)?.[1];
    if (req.method !== "GET" || !agency) return new Response("Not found", { status: 404 });

    const res = await env.LIVE.get(env.LIVE.idFromName(agency)).fetch(req);
    const headers = new Headers(res.headers);
    headers.set("cache-control", res.ok ? "public, max-age=10" : "no-store");
    headers.set("vary", "Origin");
    const origin = req.headers.get("origin");
    if (origin && env.ALLOWED_ORIGINS.split(",").includes(origin)) headers.set("access-control-allow-origin", origin);
    return new Response(res.body, { status: res.status, headers });
  },
};
