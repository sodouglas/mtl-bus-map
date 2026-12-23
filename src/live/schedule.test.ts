import assert from "node:assert/strict";
import { test } from "node:test";
import type { RouteFile, ShapePoint } from "../../shared/liveTypes.ts";
import { distanceAt } from "./motion.ts";
import { fromGps, mixedLives, runsOn, scheduledLives, serviceDay } from "./schedule.ts";
import { CITIES } from "./cities.ts";
import { setZone } from "./zone";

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

test("GPS alone says how late a train is, and moves its other stops by as much", () => {
  const now = at("2026-12-21T17:06:00-05:00");
  const half: [number, number] = [-73.6, 45.5 + 500 / 111320];
  // Half way to b, which it should have been at 30 s after leaving at 17:00.
  const v = fromGps(file, "day", "61", { lon: half[0], lat: half[1], t: now, seq: 0 }, now)!;
  assert.ok(Math.abs(v.late - 330) <= 2, String(v.late));
  assert.equal(v.calls[0][0], 2);
  assert.ok(Math.abs(v.calls[0][1] - now - 30) <= 2);
  assert.equal(v.gpsAt, now);
});

test("a train ahead of its timetable waits instead of running early", () => {
  const now = at("2026-12-21T16:55:00-05:00");
  const v = fromGps(file, "day", "61", { lon: -73.6, lat: 45.5, t: now, seq: 1 }, now)!;
  assert.equal(v.started, false);
  assert.equal(v.calls[0][1], at("2026-12-21T17:00:00-05:00"));
});

test("a partial feed: GPS wins over the timetable, which fills in the rest, and nothing shows twice", () => {
  const now = at("2026-12-21T17:01:00-05:00");
  const both = { ...file, trips: { ...file.trips, other: [0, 0, 17 * 3600, 0] as [number, number, number, number] } };
  const lives = mixedLives(both, [], [["61", "S1", "day", -73.6, 45.505, 0, now, 0], ["9", "S1", "unknown", -73.6, 45.505, 0, now, 0]], now);
  assert.deepEqual(lives.map((v) => [v.trip, v.gpsAt !== null, !!v.scheduled]), [["day", true, false], ["other", false, true]]);
  assert.equal(mixedLives(both, [["day", "S1", "61", [[3, now + 60]]]], [], now).find((v) => v.trip === "day")!.calls.length, 1);
  assert.deepEqual(mixedLives(both, [], [["61", "S1", "day", -73.6, 45.505, 0, now - 3600, 0]], now).map((v) => !!v.scheduled), [true, true]);
});

test("delays move a train without GPS, and hold until the next stop that has its own", () => {
  const now = at("2026-12-21T17:01:00-05:00");
  const [v] = mixedLives(file, [["day", "S1", "", [], [[0, "b", 120], [3, "", 300]]]], [], now);
  assert.equal(v.scheduled, undefined);
  assert.deepEqual(v.calls.map((c) => c[1] - at("2026-12-21T17:00:00-05:00")), [120, 180, 480]);
  assert.deepEqual(mixedLives(file, [["day", "S1", "", [], [[0, "elsewhere", 60]]]], [], now)[0].calls.map((c) => c[1] - at("2026-12-21T17:00:00-05:00")), [60, 120, 240]);
});

test("a late train is still shown after its timetable has ended", () => {
  const now = at("2026-12-21T17:10:00-05:00");
  assert.deepEqual(mixedLives(file, [], [], now), []);
  assert.equal(mixedLives(file, [["day", "S1", "", [], [[0, "", 600]]]], [], now).length, 1);
});

test("a cancelled train is hidden, unless its GPS says it is running", () => {
  const now = at("2026-12-21T17:01:00-05:00");
  assert.deepEqual(mixedLives(file, [["day", "S1", "", []]], [], now), []);
  assert.equal(mixedLives(file, [["day", "S1", "", []]], [["61", "S1", "day", -73.6, 45.505, 0, now, 0]], now).length, 1);
});

test("delays set the stops ahead of a train with GPS, unless its position proves them wrong", () => {
  const now = at("2026-12-21T17:01:00-05:00");
  const next = (delay: number) => mixedLives(file, [["day", "S1", "", [], [[2, "", delay]]]], [["61", "S1", "day", -73.6, 45.5 + 500 / 111320, 0, now, 0]], now)[0];
  assert.equal(next(90).calls[0][1], now + 90);
  assert.equal(next(90).gpsAt, now);
  // Due at b right now if on time, less 30 s: it is still half way there.
  assert.ok(next(-60).calls[0][1] >= now);
  const late = mixedLives(file, [["day", "S1", "", [], [[2, "", 0]]]], [["61", "S1", "day", -73.6, 45.5 + 500 / 111320, 0, now + 60, 0]], now + 60)[0];
  assert.ok(Math.abs(late.late - 90) <= 2, String(late.late));
});

test("an expired file keeps its usual days for two weeks", () => {
  const usual = { ...file, services: [{ ...weekdays, to: "20270102" }, friday] };
  assert.deepEqual(scheduledLives(usual, at("2027-01-05T17:01:00-05:00")).map((v) => v.trip), ["day"]);
  assert.deepEqual(scheduledLives(usual, at("2027-01-09T17:01:00-05:00")), []);
  assert.deepEqual(scheduledLives(usual, at("2027-01-19T17:01:00-05:00")), []);
});

test("the day starts at the open city's midnight", () => {
  setZone(CITIES.vancouver.zone);
  try {
    assert.deepEqual(serviceDay(at("2026-12-21T23:30:00-07:00")), { date: "20261221", weekday: 0, zero: at("2026-12-21T00:00:00-07:00") });
    assert.deepEqual(scheduledLives(file, at("2026-12-22T17:01:00-07:00")).map((v) => v.trip), ["day"]);
  } finally {
    setZone("America/Toronto");
  }
});
