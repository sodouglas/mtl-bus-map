import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prediction, RouteFile, ShapePoint } from "../../shared/liveTypes.ts";
import { CITIES } from "./cities.ts";
import { detailsOf, trainSize } from "./details.ts";
import { buildLive } from "./motion.ts";

const shape: ShapePoint[] = [[-79.4, 43.65, 0], [-79.36, 43.65, 3200]];
const file: RouteFile = {
  id: "S1",
  shapes: [shape],
  patterns: [{ shape: 0, dir: 0, head: "East", stops: ["a", "b", "c", "d"], seqs: [1, 2, 3, 4], dist: [0, 1000, 2000, 3000] }],
  profiles: [[0, 100, 200, 320]],
  trips: { front: [0, 0, 0], mid: [0, 0, 0], back: [0, 0, 0] },
};
const NOW = 10_000;
const live = (trip: string, calls: Prediction[]) => buildLive(file, trip, "", calls, null, NOW)!;

const front = live("front", [[4, NOW + 50]]);
const mid = live("mid", [[3, NOW + 50], [4, NOW + 170]]);
const back = live("back", [[2, NOW + 50], [3, NOW + 290]]);

test("counts stops, and names the trains either side", () => {
  const d = detailsOf(mid, [front, mid, back], NOW);
  assert.equal(d.done, 2);
  assert.equal(d.total, 4);
  assert.equal(d.ahead?.live, front);
  assert.equal(d.ahead?.apart, 120);
  assert.equal(d.behind?.live, back);
  assert.equal(d.behind?.apart, 240);
});

test("the end of the trip is exact when predicted, and about right when not", () => {
  assert.deepEqual([detailsOf(mid, [mid], NOW).ends, detailsOf(mid, [mid], NOW).about], [NOW + 170, false]);
  assert.deepEqual([detailsOf(back, [back], NOW).ends, detailsOf(back, [back], NOW).about], [NOW + 410, true]);
});

test("a train on its own has no neighbours", () => {
  const d = detailsOf(front, [front], NOW);
  assert.equal(d.ahead, null);
  assert.equal(d.behind, null);
});

test("Sheppard's trains are shorter than Yonge's", () => {
  assert.deepEqual(trainSize(CITIES.toronto, "S1"), { cars: 6, metres: 138 });
  assert.deepEqual(trainSize(CITIES.toronto, "S4"), { cars: 4, metres: 92 });
});
