import assert from "node:assert/strict";
import { test } from "node:test";
import { CITIES } from "./cities";
import { hashOf, parseCity, parseView, stepsHome } from "./view";

test("closing knows how far back the city panel is", () => {
  assert.equal(stepsHome("#/route/1/0", "#/", 0), 1);
  assert.equal(stepsHome("#/trip/1/a/", "#/route/1/0", 1), 2);
  assert.equal(stepsHome("#/", "#/trip/1/a/", 2), 0);
});

test("a shared link, or another city's panel, is no way home", () => {
  assert.equal(stepsHome("#/trip/1/b/", "#/trip/1/a/", null), null);
  assert.equal(stepsHome("#/montreal/stop/x", "#/", 0), null);
});

test("every city's links lead back to it, and links without a city are Toronto's", () => {
  for (const city of Object.values(CITIES)) {
    for (const view of [{ kind: "city" }, { kind: "route", route: "S1", dir: 1 }, { kind: "trip", route: "24", trip: "a/b", stop: null }] as const) {
      assert.equal(parseCity(hashOf(view, city)), city);
      assert.deepEqual(parseView(hashOf(view, city)), view);
    }
  }
  assert.equal(parseCity("#/stop/123"), CITIES.toronto);
  assert.equal(parseCity("#montreal"), CITIES.montreal);
});
