import assert from "node:assert/strict";
import { test } from "node:test";
import type { RouteFile, ShapePoint } from "../../shared/liveTypes.ts";
import { distanceAt } from "./motion.ts";
import { runsOn, scheduledLives, serviceDay } from "./schedule.ts";

const shape: ShapePoint[] = [[-73.6, 45.5, 0], [-73.6, 45.52, 2226]];
const weekdays = { days: "1111100", from: "20261026", to: "20261230", added: [], removed: ["20261225"] };
const friday = { days: "0000100", from: "20261225", to: "20261225", added: [], removed: [] };
const file: RouteFile = {
  id: "S1", shapes: [shape], services: [weekdays, friday],
  patterns: [{ shape: 0, dir: 0, head: "Angrignon", stops: ["a", "b", "c"], seqs: [1, 2, 3], dist: [0, 1000, 2226] }],
  profiles: [[0, 60, 180]],
  trips: { day: [0, 0, 17 * 3600, 0], late: [0, 0, 25 * 3600, 0], xmas: [0, 0, 17 * 3600, 1] },
};
const at = (iso: string) => Date.parse(iso) / 1000;

test("service day starts at local midnight, and at noon minus 12 h when clocks change", () => {
  assert.deepEqual(serviceDay(at("2026-12-21T23:30:00-05:00")), { date: "20261221", weekday: 0, zero: at("2026-12-21T00:00:00-05:00") });
  assert.equal(serviceDay(at("2026-07-01T12:00:00-04:00")).zero, at("2026-07-01T00:00:00-04:00"));
  assert.equal(serviceDay(at("2027-03-14T12:00:00-04:00")).zero, at("2027-03-13T23:00:00-05:00"));
});

test("holidays replace the usual service", () => {
  assert.equal(runsOn(weekdays, "20261224", 3), true);
  assert.equal(runsOn(weekdays, "20261225", 4), false);
  assert.equal(runsOn(weekdays, "20261226", 5), false);
  assert.deepEqual(scheduledLives(file, at("2026-12-25T17:01:00-05:00")).map((v) => v.trip), ["xmas"]);
});

test("a scheduled train is between the right stations at the right time", () => {
  const now = at("2026-12-21T17:02:00-05:00");
  const [v] = scheduledLives(file, now);
  assert.equal(v.trip, "day");
  assert.equal(v.scheduled, true);
  assert.equal(v.gpsAt, null);
  assert.equal(distanceAt(v.knots, now), 1613);
});

test("trips after midnight belong to the day before", () => {
  assert.deepEqual(scheduledLives(file, at("2026-12-22T01:01:00-05:00")).map((v) => v.trip), ["late"]);
  assert.deepEqual(scheduledLives(file, at("2026-12-21T01:01:00-05:00")), []);
});

test("trains about to leave are listed but not started", () => {
  const [v] = scheduledLives(file, at("2026-12-21T16:50:00-05:00"));
  assert.equal(v.started, false);
});

test("an expired file keeps its usual days for two weeks", () => {
  const usual = { ...file, services: [{ ...weekdays, to: "20270102" }, friday] };
  assert.deepEqual(scheduledLives(usual, at("2027-01-05T17:01:00-05:00")).map((v) => v.trip), ["day"]);
  assert.deepEqual(scheduledLives(usual, at("2027-01-09T17:01:00-05:00")), []);
  assert.deepEqual(scheduledLives(usual, at("2027-01-19T17:01:00-05:00")), []);
});
