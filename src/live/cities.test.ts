import assert from "node:assert/strict";
import { test } from "node:test";
import { agencyOf, CITIES, feedOf, isLive, trainOf } from "./cities.ts";

const { toronto, montreal } = CITIES;

test("each route belongs to one agency, and buses to the main one", () => {
  assert.deepEqual(["24", "S1", "RA", "X1"].map((id) => agencyOf(montreal, id).id), ["stm", "stm", "rem", "exo"]);
  assert.deepEqual(["504", "S1"].map((id) => agencyOf(toronto, id).id), ["ttc", "ttc"]);
});

test("exo is live until its feed stops answering, the metro and the REM never are", () => {
  assert.deepEqual(["24", "S1", "RA", "X1"].map((id) => isLive(montreal, id)), [true, false, false, true]);
  assert.equal(isLive(montreal, "X1", ["exo"]), false);
  // A bus has no timetable to fall back on here, so it stays "live, but missing".
  assert.equal(isLive(montreal, "24", ["stm"]), true);
  assert.equal(isLive(toronto, "S1", ["ttc"]), true);
});

test("Lines 5 and 6 follow their timetables, the rest of the TTC is live", () => {
  assert.deepEqual(["S1", "S2", "S4", "S5", "S6", "506"].map((id) => isLive(toronto, id)), [true, true, true, false, false, true]);
});

test("trains come together, buses by route", () => {
  assert.equal(feedOf(montreal, "X1"), "/exo/subway");
  assert.equal(feedOf(montreal, "24"), "/stm/route/24");
  assert.equal(feedOf(toronto, "S1"), "/ttc/subway");
});

test("a line's own train size wins over its agency's", () => {
  assert.equal(trainOf(montreal, "S5")[0], 6);
  assert.equal(trainOf(montreal, "S1")[0], 9);
});
