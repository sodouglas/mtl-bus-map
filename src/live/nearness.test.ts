import assert from "node:assert/strict";
import { test } from "node:test";
import { CITIES } from "./cities";
import { nearness } from "./nearness";

test("the whole city shows trains only", () => {
  for (const zoom of Object.values(CITIES).flatMap((c) => c.zoom)) {
    assert.equal(nearness("subway", zoom), 1);
    assert.equal(nearness("streetcar", zoom), 0);
    assert.equal(nearness("bus", zoom), 0);
  }
});

test("streetcars come in before buses, and everything shows around a stop", () => {
  assert.equal(nearness("streetcar", 13.4), 1);
  assert.equal(nearness("bus", 13.4), 0);
  assert.ok(nearness("bus", 14) > 0 && nearness("bus", 14) < 1);
  assert.equal(nearness("bus", 15.6), 1);
});
