import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pattern, RouteFile, ShapePoint } from "../../shared/liveTypes.ts";
import { along, apart, basisOf, beside, between, buildKnots, buildLive, classifyGap, distanceAt, findGaps, hasFreshGps, lagLeft, lateness, secondsOfDay, snap, statusOf } from "./motion.ts";

// A street running due east for 3 km, then the same street back west.
const LAT = 43.65;
const LON = -79.4;
const kx = 111320 * Math.cos((LAT * Math.PI) / 180);
const east = (m: number) => LON + m / kx;
const loop: ShapePoint[] = [[LON, LAT, 0], [east(3000), LAT, 3000], [LON, LAT, 6000]];
const pattern: Pattern = { shape: 0, dir: 0, head: "East", stops: ["a", "b", "c", "d", "e"], seqs: [1, 2, 3, 4, 5], dist: [0, 1000, 3000, 5000, 6000] };
const profile = [0, 120, 360, 600, 720];

test("along finds a point and heading", () => {
  const p = along(loop, 1500);
  assert.ok(Math.abs(p.lon - east(1500)) < 1e-6);
  assert.ok(Math.abs(p.bearing - 90) < 0.1);
  assert.ok(Math.abs(along(loop, 4000).bearing - 270) < 0.1);
});

test("beside keeps each direction right of travel, so opposing trains on one line pass each other", () => {
  const out = beside(loop, 1500, 10, 50);
  const back = beside(loop, 4500, 10, 50);
  assert.ok(Math.abs((out.lat - LAT) * 111320 + 10) < 0.01, "eastbound is south of the line");
  assert.ok(Math.abs((back.lat - LAT) * 111320 - 10) < 0.01, "westbound is north of it");
  assert.deepEqual(beside(loop, 1500, 0, 50), along(loop, 1500));
});

test("beside turns a corner without jumping sideways", () => {
  const corner: ShapePoint[] = [[LON, LAT, 0], [east(1000), LAT, 1000], [east(1000), LAT + 1000 / 111320, 2000]];
  let was = beside(corner, 800, 20, 60);
  for (let d = 801; d <= 1200; d++) {
    const p = beside(corner, d, 20, 60);
    assert.ok(Math.hypot((p.lon - was.lon) * kx, (p.lat - was.lat) * 111320) < 2, `jumped at ${d} m`);
    was = p;
  }
});

test("snap uses the window to pick the right pass of an out-and-back route", () => {
  assert.ok(Math.abs(snap(loop, east(1000), LAT, 0, 3000).d - 1000) < 1);
  assert.ok(Math.abs(snap(loop, east(1000), LAT, 3000, 6000).d - 5000) < 1);
});

test("apart says how far a drawn spot is from where a vehicle should be, on the right pass", () => {
  assert.equal(Math.round(apart(loop, east(1000), LAT, 1300)!), -300);
  assert.equal(Math.round(apart(loop, east(1000), LAT, 4800)!), 200);
  assert.equal(apart(loop, east(1000), LAT + 0.01, 1000), null);
});

test("a vehicle drawn behind catches up quickly, one drawn ahead never backs up faster than a walk", () => {
  assert.equal(lagLeft(-300, 0), -300);
  assert.ok(lagLeft(-300, 30) > -10);
  assert.equal(lagLeft(600, 10), 580);
  assert.equal(lagLeft(600, 400), 0);
});

test("a GPS fix and the next prediction are interpolated", () => {
  const knots = buildKnots(pattern, profile, loop, [[3, 1100], [4, 1400]], { lon: east(1000), lat: LAT, t: 1000, seq: 3 });
  assert.equal(Math.round(distanceAt(knots, 1050)), 2000);
  assert.equal(Math.round(distanceAt(knots, 1250)), 4000);
  assert.equal(Math.round(distanceAt(knots, 9999)), 5000);
});

test("without GPS, position comes from the scheduled run time between stops", () => {
  const knots = buildKnots(pattern, profile, loop, [[3, 1240]], null);
  assert.equal(Math.round(distanceAt(knots, 1120)), 2000);
});

test("a fix far from the route is ignored", () => {
  const knots = buildKnots(pattern, profile, loop, [[3, 1240]], { lon: east(1000), lat: LAT + 0.01, t: 1100, seq: 3 });
  assert.equal(knots[0][0], 1000);
});

test("a lagging stop counter still finds the vehicle near its next predicted stop", () => {
  const knots = buildKnots(pattern, profile, loop, [[5, 2000]], { lon: east(800), lat: LAT, t: 1900, seq: 1 });
  assert.equal(knots[0][0], 1900);
  assert.equal(buildKnots(pattern, profile, loop, [[4, 2000]], { lon: east(2600), lat: LAT, t: 1900, seq: 1 })[0][0], 1900);
});

test("lateness handles daytime and trips past midnight", () => {
  const noon = Date.UTC(2026, 11, 21, 17, 0, 0) / 1000; // 12:00 EST
  assert.equal(secondsOfDay(noon), 43200);
  assert.equal(lateness(noon, 43200 - 300), 300);
  assert.equal(lateness(noon, 43200 + 120), -120);
  const after = Date.UTC(2026, 11, 22, 5, 10, 0) / 1000; // 00:10 EST
  assert.equal(lateness(after, 24 * 3600 + 300), 300);
  assert.equal(statusOf(-61), "early");
  assert.equal(statusOf(180), "ontime");
  assert.equal(statusOf(181), "late");
});

test("gap thresholds", () => {
  assert.equal(classifyGap(60, 480), "bunched");
  assert.equal(classifyGap(480, 480), "normal");
  assert.equal(classifyGap(1020, 420), "long");
});

test("findGaps pairs each vehicle with the one ahead, once", () => {
  const now = Date.UTC(2026, 11, 21, 17, 0, 0) / 1000;
  const file: RouteFile = { id: "1", shapes: [loop], patterns: [pattern], profiles: [profile], trips: { x: [0, 0, 43000], y: [0, 0, 43600], z: [0, 0, 44200] } };
  const x = buildLive(file, "x", "1", [[4, now + 60], [5, now + 180]], null, now)!;
  const y = buildLive(file, "y", "2", [[3, now + 10], [4, now + 90], [5, now + 200]], null, now)!;
  const z = buildLive(file, "z", "3", [[2, now + 1000], [3, now + 1250], [4, now + 1500], [5, now + 1650]], null, now)!;
  const gaps = findGaps([z, x, y], now);
  assert.equal(gaps.length, 2);
  const yGap = gaps.find((g) => g.behind === y)!;
  assert.equal(yGap.ahead, x);
  assert.equal(yGap.actual, 30);
  assert.equal(yGap.scheduled, 600);
  assert.equal(yGap.kind, "bunched");
  assert.equal(gaps.find((g) => g.behind === z)!.kind, "long");
});

test("a trip whose last prediction is well past is finished, not late", () => {
  const now = 1_800_000_000;
  const file: RouteFile = { id: "1", shapes: [loop], patterns: [pattern], profiles: [profile], trips: { x: [0, 0, 43000] } };
  assert.equal(buildLive(file, "x", "1", [[4, now - 700], [5, now - 600]], null, now), null);
  assert.ok(buildLive(file, "x", "1", [[4, now - 700], [5, now + 60]], null, now));
});

test("between says which stop is next and how far along the stretch it is", () => {
  const v = { pattern } as Parameters<typeof between>[0];
  assert.deepEqual(between(v, 1500), { next: 2, progress: 0.25, left: 1500 });
  assert.equal(between(v, 0).next, 1);
  assert.deepEqual(between(v, 6000), { next: 4, progress: 1, left: 0 });
});

test("only a recent GPS report counts as live", () => {
  assert.equal(hasFreshGps({ gpsAt: 1000 }, 1050), true);
  assert.equal(hasFreshGps({ gpsAt: 1000 }, 1121), false);
  assert.equal(hasFreshGps({ gpsAt: null }, 1050), false);
});

test("a vehicle is live, predicted or scheduled, never two of them", () => {
  assert.equal(basisOf({ gpsAt: 1000 }, 1050), "live");
  assert.equal(basisOf({ gpsAt: 1000 }, 1121), "predicted");
  assert.equal(basisOf({ gpsAt: null }, 1050), "predicted");
  assert.equal(basisOf({ gpsAt: null, scheduled: true }, 1050), "scheduled");
});
