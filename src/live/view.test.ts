import assert from "node:assert/strict";
import { test } from "node:test";
import { stepsHome } from "./view";

test("closing knows how far back the city panel is", () => {
  assert.equal(stepsHome("#/route/1/0", "#/", 0), 1);
  assert.equal(stepsHome("#/trip/1/a/", "#/route/1/0", 1), 2);
  assert.equal(stepsHome("#/", "#/trip/1/a/", 2), 0);
});

test("a shared link, or another city's panel, is no way home", () => {
  assert.equal(stepsHome("#/trip/1/b/", "#/trip/1/a/", null), null);
  assert.equal(stepsHome("#/montreal/stop/x", "#/", 0), null);
});
