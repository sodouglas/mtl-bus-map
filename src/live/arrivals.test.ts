import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prediction, RouteFile } from "../../shared/liveTypes.ts";
import { arrivalsAround, arrivalsAt } from "./arrivals.ts";
import { buildLive } from "./motion.ts";
import type { Place } from "./stations.ts";

const NOW = 10_000;
const file: RouteFile = {
  id: "24",
  shapes: [[[-79.4, 43.65, 0], [-79.36, 43.65, 3200]]],
  patterns: [{ shape: 0, dir: 0, head: "West towards Villa-Maria Station", stops: ["a", "b", "c"], seqs: [1, 2, 3], dist: [0, 1000, 2000] }],
  profiles: [[0, 100, 200]],
  trips: { one: [0, 0, 0], two: [0, 0, 0] },
};
const bus = (trip: string, calls: Prediction[]) => buildLive(file, trip, "", calls, null, NOW)!;
const at = (id: string): Place => ({ id, name: id, lon: 0, lat: 0, routes: ["24"], platforms: [id], station: false, part: null, short: id, outside: [], dots: [] });
const lives = new Map([["24", [bus("one", [[2, NOW + 600], [3, NOW + 700]]), bus("two", [[2, NOW + 60], [3, NOW + 160]])]]]);

test("groups a line's vehicles by destination, soonest first", () => {
  const [group, ...others] = arrivalsAt(at("b"), lives, NOW);
  assert.equal(others.length, 0);
  assert.equal(group.head, "Villa-Maria");
  assert.deepEqual(group.next.map((n) => n.v.trip), ["two", "one"]);
});

test("nothing leaves from a trip's last stop", () => {
  assert.deepEqual(arrivalsAt(at("c"), lives, NOW), []);
});

test("around a place, each destination is listed once, at the nearest stop", () => {
  const rows = arrivalsAround([at("b"), at("a"), at("c")], lives, NOW);
  assert.deepEqual(rows.map((r) => [r.place.id, r.head]), [["b", "Villa-Maria"]]);
});
