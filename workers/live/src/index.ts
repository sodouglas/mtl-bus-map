/**
 * Cloudflare Worker for the live page. All visitors go through ONE Durable
 * Object, so an agency sees one client however many people are watching. (A plain
 * Worker cache is separate in every Cloudflare location, so it can't promise that.)
 *
 * One object for all agencies, not one each: the free plan allows 13,000 GB-s a day, and an object in
 * steady use takes 11,060 of them. Two busy ones would use it up and stop all live data until midnight UTC.
 */
import { AGENCIES, Poller, respond, type Budget, type Keys } from "../../../shared/poller.ts";

interface Stub {
  fetch(req: Request): Promise<Response>;
}
interface State {
  storage: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void> };
}
interface Env extends Keys {
  LIVE: { idFromName(name: string): unknown; get(id: unknown): Stub };
  /** Comma-separated origins allowed to read the data. */
  ALLOWED_ORIGINS: string;
}

/** Any fixed name would do. This one already keeps what is left of TransLink's daily requests. */
const OBJECT = "translink";

const PATH = new RegExp(`^/api/(${Object.keys(AGENCIES).join("|")})(/.*)$`);

export class LiveFeed {
  private readonly env: Env;
  private readonly state: State;
  private readonly pollers = new Map<string, Poller>();

  constructor(state: State, env: Env) {
    this.state = state;
    this.env = env;
  }

  async fetch(req: Request): Promise<Response> {
    const [, agency, path] = PATH.exec(new URL(req.url).pathname)!;
    let poller = this.pollers.get(agency);
    if (!poller) {
      // Only TransLink has a daily allowance, so only its poller uses this.
      poller = new Poller(AGENCIES[agency as keyof typeof AGENCIES](this.env), undefined, undefined, {
        load: () => this.state.storage.get("budget") as Promise<Budget | undefined>,
        save: (budget) => void this.state.storage.put("budget", budget),
      });
      this.pollers.set(agency, poller);
    }
    const { status, body } = await respond(poller, path);
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method !== "GET" || !PATH.test(new URL(req.url).pathname)) return new Response("Not found", { status: 404 });

    const res = await env.LIVE.get(env.LIVE.idFromName(OBJECT)).fetch(req);
    const headers = new Headers(res.headers);
    headers.set("cache-control", res.ok ? "public, max-age=10" : "no-store");
    headers.set("vary", "Origin");
    const origin = req.headers.get("origin");
    if (origin && env.ALLOWED_ORIGINS.split(",").includes(origin)) headers.set("access-control-allow-origin", origin);
    return new Response(res.body, { status: res.status, headers });
  },
};
