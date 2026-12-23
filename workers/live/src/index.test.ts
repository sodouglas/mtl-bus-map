import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { LiveFeed } from "./index.ts";

/** Stands in for Cloudflare: one LiveFeed per name, with its own storage. */
function cloud() {
  const objects = new Map<string, LiveFeed>();
  const env: Parameters<typeof worker.fetch>[1] = {
    ALLOWED_ORIGINS: "https://routely.ca",
    LIVE: {
      idFromName: (name) => name,
      get: (id) => {
        const name = id as string;
        if (!objects.has(name)) objects.set(name, new LiveFeed({ storage: { get: () => Promise.resolve(undefined), put: () => Promise.resolve() } }, env));
        return objects.get(name)!;
      },
    },
  };
  return { objects, get: (path: string) => worker.fetch(new Request(`https://live.example${path}`, { headers: { origin: "https://routely.ca" } }), env) };
}

test("every agency shares one Durable Object, and keeps its own poller", async () => {
  const { objects, get } = cloud();
  // Without keys these answer without calling anyone.
  for (const [agency, name] of [["stm", "STM"], ["exo", "exo"], ["translink", "TransLink"]]) {
    const res = await get(`/api/${agency}/vehicles`);
    assert.equal(res.status, 501);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://routely.ca");
    assert.deepEqual(await res.json(), { error: `${name} needs a key` });
  }
  assert.equal(objects.size, 1);
});

test("unknown paths never reach the object", async () => {
  const { objects, get } = cloud();
  assert.equal((await get("/api/nobody/vehicles")).status, 404);
  assert.equal(objects.size, 0);
});
