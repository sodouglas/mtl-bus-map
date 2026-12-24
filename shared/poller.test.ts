import assert from "node:assert/strict";
import { test } from "node:test";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { Poller, REM, TTC, exo, respond, stm, translink, type Agency, type Budget } from "./poller.ts";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

const feed = (timestamp: number) =>
  new Uint8Array(FeedMessage.encode(
    FeedMessage.fromObject({
      header: { gtfsRealtimeVersion: "2.0", timestamp },
      entity: [
        { id: "1", vehicle: { trip: { tripId: "t1", routeId: "504" }, vehicle: { id: "4400" }, position: { latitude: 43.6, longitude: -79.4, bearing: 90 }, timestamp } },
        { id: "2", vehicle: { vehicle: { id: "9999" }, position: { latitude: 43.6, longitude: -79.4 } } },
      ],
    }),
  ).finish());

function setup(reply: (now: number) => Response, agency: Agency = TTC) {
  const clock = { now: 1_000_000 };
  const poller = new Poller(agency, (async () => reply(clock.now)) as typeof fetch, () => clock.now);
  return { clock, poller };
}

test("many visitors cost one upstream call", async () => {
  const { poller } = setup((now) => new Response(feed(now)));
  await Promise.all(Array.from({ length: 200 }, () => respond(poller, "/vehicles")));
  await respond(poller, "/vehicles");
  assert.equal(poller.calls, 1);
});

test("vehicles that aren't running a trip are dropped", async () => {
  const { poller } = setup((now) => new Response(feed(now)));
  const { body } = await respond(poller, "/vehicles");
  assert.deepEqual(JSON.parse(body).rows.map((r: unknown[]) => r[0]), ["4400"]);
});

test("steady viewing stays at or below 3 calls a minute per feed", async () => {
  const { clock, poller } = setup((now) => new Response(feed(now - 5)));
  for (let s = 0; s < 3600; s += 5) {
    clock.now += 5;
    await respond(poller, "/vehicles");
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(poller.calls <= 180 && poller.calls >= 90, String(poller.calls));
});

test("errors back off and stale data expires", async () => {
  const { clock, poller } = setup(() => new Response("no", { status: 429 }));
  for (let s = 0; s < 3600; s += 5) {
    clock.now += 5;
    assert.equal((await respond(poller, "/vehicles")).status, 503);
  }
  assert.ok(poller.calls <= 11, String(poller.calls));
});

test("a failing feed says why, without repeating the agency's words", async () => {
  const said = async (reply: () => Response) => (await respond(setup(reply).poller, "/vehicles")).body;
  assert.equal(await said(() => new Response("Invalid key abc123", { status: 400 })), '{"error":"TTC vehicles feed unavailable: HTTP 400"}');
  assert.match(await said(() => new Response("<html>")), /unreadable reply"}$/);
});

test("unknown paths are 404 and never reach TTC", async () => {
  const { poller } = setup((now) => new Response(feed(now)));
  assert.equal((await respond(poller, "/route/../x")).status, 404);
  assert.equal(poller.calls, 0);
});

test("one empty feed doesn't wipe the map, but a lasting one is believed", async () => {
  const none = (now: number) => new Uint8Array(FeedMessage.encode(FeedMessage.fromObject({ header: { gtfsRealtimeVersion: "2.0", timestamp: now }, entity: [] })).finish());
  let empty = false;
  const { clock, poller } = setup((now) => new Response(empty ? none(now) : feed(now)));
  const rows = async () => {
    await respond(poller, "/vehicles");
    await new Promise((r) => setImmediate(r));
    return JSON.parse((await respond(poller, "/vehicles")).body).rows.length;
  };
  assert.equal(await rows(), 1);

  empty = true;
  clock.now += 35;
  assert.equal(await rows(), 1);
  const calls = poller.calls;
  empty = false;
  clock.now += 6;
  assert.equal(await rows(), 1);
  assert.equal(poller.calls, calls + 1, "retries soon after an empty feed");

  empty = true;
  const before = poller.calls;
  let last = 1;
  for (let s = 0; s < 600; s += 5) {
    clock.now += 5;
    last = await rows();
  }
  assert.equal(last, 0);
  assert.ok(poller.calls - before <= 24, `stays polite: ${poller.calls - before}`);
});

test("alerts keep what affects riders now, and use our ids for subway lines", async () => {
  const text = (t: string) => ({ headerText: { translation: [{ text: t, language: "en" }] } });
  const { poller } = setup((now) => new Response(new Uint8Array(FeedMessage.encode(
    FeedMessage.fromObject({
      header: { gtfsRealtimeVersion: "2.0", timestamp: now },
      entity: [
        { id: "1", alert: { effect: 1, activePeriod: [{ start: now - 60 }], informedEntity: [{ routeId: "5", stopId: "a" }, { routeId: "5", stopId: "b" }], ...text("Line 5: no service") } },
        { id: "2", alert: { effect: 4, activePeriod: [{ start: now + 60 }], informedEntity: [{ routeId: "504" }], ...text("504: starts later") } },
        { id: "3", alert: { effect: 6, activePeriod: [{ start: now - 60, end: now - 1 }], informedEntity: [{ routeId: "88" }], ...text("88: over") } },
        { id: "4", alert: { effect: 10, informedEntity: [{ routeId: "5" }], ...text("Tell us about your experience") } },
        { id: "5", alert: { effect: 6, informedEntity: [{ routeId: "504" }], ...text("– Route change, due to construction") } },
        { id: "6", alert: { effect: 11, informedEntity: [{ stopId: "13863" }], ...text("Bloor-Yonge: Escalator out of service") } },
        { id: "7", alert: { effect: 11, informedEntity: [{ stopId: "13760" }], ...text("Bathurst: Elevator 3B2L out of service") } },
      ],
    }),
  ).finish())));
  const { body } = await respond(poller, "/alerts");
  assert.deepEqual(JSON.parse(body).rows.map((r: unknown[]) => r.slice(0, 4)), [
    ["closed", "Line 5: no service", ["S5"], []],
    ["change", "Route change, due to construction", ["504"], []],
    ["access", "Bloor-Yonge: Escalator out of service", [], ["S13863"]],
    ["lift", "Bathurst: Elevator 3B2L out of service", [], ["S13760"]],
  ]);
});

test("STM's status says which metro lines aren't running normally", async () => {
  const alert = (route: string, en: string, extra = {}) => ({ active_periods: { start: 1, end: null }, informed_entities: [{ route_short_name: route }], description_texts: [{ language: "fr", text: "fr" }, { language: "en", text: en }], ...extra });
  const { poller } = setup((now) => Response.json({
    header: { timestamp: now },
    alerts: [
      alert("1", "Service interrupted between Berri-UQAM and Papineau. <a href='x'>Details</a>"),
      alert("2", "Normal m\u00e9tro service"),
      alert("4", "Slowdown. Service will return to normal soon."),
      alert("5", "Entrance closed", { informed_entities: [{ route_short_name: "5" }, { stop_code: "10240" }] }),
      alert("24", "Detour until January"),
      alert("55", "Over", { active_periods: { start: 1, end: 2 } }),
    ],
  }), stm("k"));
  const { body } = await respond(poller, "/alerts");
  assert.deepEqual(JSON.parse(body).rows.map((r: unknown[]) => r.slice(0, 3)), [
    ["closed", "Service interrupted between Berri-UQAM and Papineau. Details", ["S1"]],
    ["delay", "Slowdown. Service will return to normal soon.", ["S4"]],
    ["change", "Detour until January", ["24"]],
  ]);
});

test("STM's status counts as current for as long as STM serves it", async () => {
  const status = { header: { timestamp: 1_000_000 }, alerts: [{ active_periods: { start: 1, end: null }, informed_entities: [{ route_short_name: "24" }], description_texts: [{ language: "en", text: "Detour" }] }] };
  const { clock, poller } = setup(() => Response.json(status), stm("k"));
  for (let s = 0; s < 3600; s += 60) {
    clock.now += 60;
    assert.equal((await respond(poller, "/alerts")).status, 200);
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(poller.calls <= 60, String(poller.calls));
});

test("without its key, STM is never called and the page is told so", async () => {
  const { poller } = setup(() => new Response("no"), stm(undefined));
  assert.equal((await respond(poller, "/vehicles")).status, 501);
  assert.equal(poller.calls, 0);
});

test("exo's trains get ids of their own, and its key never goes in the address", async () => {
  const asked: [string, RequestInit][] = [];
  const message = (now: number) => new Uint8Array(FeedMessage.encode(FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: "2.0", timestamp: now },
    entity: [
      { id: "1", vehicle: { trip: { tripId: "t1", routeId: "1" }, vehicle: { id: "61" }, position: { latitude: 45.4, longitude: -73.9 }, timestamp: now } },
      { id: "2", tripUpdate: { trip: { tripId: "t1", routeId: "1" }, stopTimeUpdate: [{ stopSequence: 3, arrival: { time: now + 60 } }] } },
      { id: "3", alert: { effect: 1, informedEntity: [{ routeId: "1" }], headerText: { translation: [{ text: "Aucun service", language: "fr" }] } } },
    ],
  })).finish());
  const poller = new Poller(exo(" k1 "), (async (url: string, init: RequestInit) => (asked.push([url, init]), new Response(message(1_000_000)))) as unknown as typeof fetch, () => 1_000_000);
  const first = async (path: string) => JSON.parse((await respond(poller, path)).body).rows[0];
  assert.deepEqual((await first("/vehicles")).slice(0, 3), ["61", "X1", "t1"]);
  assert.deepEqual((await first("/subway")).slice(0, 2), ["t1", "X1"]);
  assert.deepEqual((await first("/alerts")).slice(0, 3), ["closed", "Aucun service", ["X1"]]);
  assert.equal(asked.length, 3);
  for (const [url, { headers }] of asked) {
    assert.ok(!url.includes("k1"));
    assert.equal((headers as Record<string, string>)["Ocp-Apim-Subscription-Key"], "k1");
  }
});

test("without its key, exo is never called", async () => {
  const { poller } = setup(() => new Response("no"), exo(undefined));
  assert.equal((await respond(poller, "/subway")).status, 501);
  assert.equal(poller.calls, 0);
});

test("the REM's alerts hold even when its file is old", async () => {
  const { poller } = setup(() => new Response(new Uint8Array(FeedMessage.encode(FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: "2.0", timestamp: 1 },
    entity: [{ id: "1", alert: { effect: 1, informedEntity: [{ routeId: "A" }], headerText: { translation: [{ text: "No service", language: "en" }] } } }],
  })).finish())), REM);
  assert.deepEqual(JSON.parse((await respond(poller, "/alerts")).body).rows[0].slice(0, 3), ["closed", "No service", ["RA"]]);
});

test("STM stays well inside its daily limit", async () => {
  const { clock, poller } = setup((now) => new Response(feed(now - 5)), stm("k"));
  for (let s = 0; s < 3600; s += 5) {
    clock.now += 5;
    await Promise.all(["/vehicles", "/route/24"].map((p) => respond(poller, p)));
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(poller.calls * 24 < 7000, String(poller.calls));
});

test("exo's delays and cancellations are kept, and an unreadable feed says what it looks like", async () => {
  const trips = (entity: object[]) => new Uint8Array(FeedMessage.encode(FeedMessage.fromObject({ header: { gtfsRealtimeVersion: "2.0", timestamp: 1_000_000 }, entity })).finish());
  const read = async (agency: Agency, entity: object[]) => JSON.parse((await respond(setup(() => new Response(trips(entity)), agency).poller, "/subway")).body);
  const sent = [
    { id: "1", tripUpdate: { trip: { tripId: "a", routeId: "1" }, stopTimeUpdate: [{ stopId: "MTL2C", departure: { delay: 120 } }, { stopId: "MTL1C", arrival: { delay: 0 } }] } },
    { id: "2", tripUpdate: { trip: { tripId: "b", routeId: "1", scheduleRelationship: 3 } } },
    { id: "3", tripUpdate: { trip: { tripId: "c", routeId: "1" }, stopTimeUpdate: [{ stopId: "MTL2C", departure: {} }] } },
  ];
  assert.deepEqual((await read(exo("k"), sent)).rows, [["a", "X1", "", [], [[0, "XMTL2C", 120], [0, "XMTL1C", 0]]], ["b", "X1", "", []]]);
  assert.deepEqual((await read(TTC, sent)).rows, []);
  assert.match((await read(exo("k"), sent.slice(2))).unused, /^1, such as .*"MTL2C"/);
});

test("TransLink never gets more than its daily limit, even across restarts, and never goes quiet", async () => {
  const clock = { now: 1_000_000 };
  let kept: Budget | undefined;
  const asked: number[] = [];
  const get = (async (url: string) => {
    asked.push(clock.now);
    return new Response(url.includes("alerts") ? new Uint8Array(FeedMessage.encode(FeedMessage.fromObject({ header: { gtfsRealtimeVersion: "2.0", timestamp: 1 } })).finish()) : feed(clock.now - 5));
  }) as unknown as typeof fetch;
  const start = () => new Poller(translink("k"), get, () => clock.now, { load: async () => kept, save: (b) => void (kept = { ...b }) });
  let poller = start();
  for (let s = 0; s < 2 * 86400; s += 20) {
    clock.now += 20;
    if (s % 7200 === 0) poller = start();
    await Promise.all(["/vehicles", "/route/99", "/alerts"].map((p) => respond(poller, p)));
  }
  await new Promise((r) => setImmediate(r));
  const most = Math.max(...asked.map((from, i) => asked.findIndex((t, j) => j > i && t >= from + 86400) - i));
  assert.ok(most <= 1000 && most > 700, String(most));
  const gaps = asked.slice(1).map((t, i) => t - asked[i]);
  assert.ok(Math.max(...gaps) < 360, String(Math.max(...gaps)));
});

test("TransLink's buses without a bearing or GPS, and its alerts", async () => {
  const send = (entity: object[]) => () => new Response(new Uint8Array(FeedMessage.encode(FeedMessage.fromObject({ header: { gtfsRealtimeVersion: "2.0", timestamp: 1_000_000 }, entity })).finish()));
  const read = async (entity: object[], path: string) => JSON.parse((await respond(setup(send(entity), translink("k")).poller, path)).body).rows;
  const bus = (id: string, latitude: number, longitude: number) => ({ id, vehicle: { trip: { tripId: id, routeId: "6627" }, vehicle: { id }, position: { latitude, longitude } } });
  assert.deepEqual((await read([bus("1", 49.25, -123.1), bus("2", 0, 0)], "/vehicles")).map((r: unknown[]) => [r[0], r[5]]), [["1", -1]]);
  const alert = (id: string, informedEntity: object[]) => ({ id, alert: { effect: 1, informedEntity, headerText: { translation: [{ text: id, language: "en" }] } } });
  const rows = await read([alert("line", [{ routeId: "30053" }]), alert("stop", [{ routeId: "30053", stopId: "8039" }]), alert("bus", [{ routeId: "6627" }])], "/alerts");
  // A closed stop must not take every train of its line off the map.
  assert.deepEqual(rows.map((r: unknown[]) => r.slice(0, 3)), [["closed", "line", ["S30053"]], ["change", "stop", ["S30053"]], ["closed", "bus", ["6627"]]]);
  // One cancelled trip isn't a closed line, and what is over isn't news.
  const cancelled = "701 Coquitlam Central Station trip leaving Haney Place @ Bay 2 at 1:35 pm is cancelled today due to operational issue.";
  const said = await read([cancelled, "REINSTATED:  316 Scottsdale trip leaving Surrey Central Station @ Bay 7 at 2:44 pm is no longer cancelled today.", "UPDATE: 2:35 PM 50 Waterfront Station detour has cleared. Service is returning to regular route."].map((t) => alert(t, [{ routeId: "6749" }])), "/alerts");
  assert.deepEqual(said.map((r: unknown[]) => r.slice(0, 2)), [["change", cancelled]]);
});

test("STM's elevators come from its public page, without the key, and in its own words when one is out", async () => {
  const block = (line: string, station: string, elevator: string) => `<div class="contents" id="equipment-status-${line}-${station}"><div>${elevator}</div><div><img class="w-8" alt="Escalator in service" src="/img/escalator_service_in.svg" /></div></div>`;
  const works = '<img class="w-8" alt="Normal elevator service" src="/img/elevator_service_in.svg" />';
  const pages: Record<string, string> = {
    1: block("1", "10146", works) + block("1", "10138", ""),
    2: block("2", "10146", '<img class="w-8" alt="Elevator out of service" src="/img/elevator_service_warning.svg" />'),
    4: block("4", "10146", ""),
    5: "",
  };
  const asked: (RequestInit["headers"] | undefined)[] = [];
  const read = (key: string | undefined, page: (line: string) => string) => {
    const get = (async (url: string, init: RequestInit) => (asked.push(init.headers), new Response(page(url.slice(-1))))) as unknown as typeof fetch;
    return respond(new Poller(stm(key), get, () => 1_000_000), "/lifts");
  };
  const rows = [["S1", "10146", ""], ["S2", "10146", "Elevator out of service"]];
  assert.deepEqual(JSON.parse((await read("secret", (line) => pages[line])).body), { t: 1_000_000, rows });
  assert.deepEqual(JSON.parse((await read(undefined, (line) => pages[line])).body).rows, rows);
  assert.ok(asked.length === 8 && asked.every((h) => h === undefined));
  // A page without elevators has changed. That must not pass for "all is well".
  assert.equal((await read("k", () => "<html>")).status, 503);
});
