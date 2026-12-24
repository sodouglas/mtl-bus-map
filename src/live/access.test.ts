import assert from "node:assert/strict";
import { test } from "node:test";
import type { AlertRow, StopRow } from "../../shared/liveTypes.ts";
import { accessOf, liftAlerts, reachable } from "./access.ts";
import { CITIES } from "./cities.ts";
import { toPlaces } from "./stations.ts";

const placesOf = (stops: StopRow[]) => toPlaces(stops, (r) => /^[SRX]/.test(r));

test("a stop the agency says nothing about is unknown, never accessible", () => {
  const { list } = placesOf([["Xa", "Hudson", -74, 45, ["X1"], 0], ["Xb", "Dorval", -73, 45, ["X1"]]]);
  for (const place of list) {
    const a = accessOf(CITIES.montreal, place, [], {}, 0);
    assert.deepEqual([a.yes, a.no, a.unknown], [[], [], ["X1"]]);
    assert.equal(reachable(place, "X1", place.id, []), null);
  }
});

test("an interchange can be step-free for some of its lines only", () => {
  const { list: [berri] } = placesOf([["S11", "Berri-UQAM", -73.56, 45.51, ["S1", "S2", "S4"], ["S1", "S2"], "10146"]]);
  assert.deepEqual(berri.stepFree, { yes: ["S1", "S2"], no: ["S4"] });
  const out = liftAlerts([["S1", "10146", "Elevator out of service"], ["S2", "10146", ""]], [berri]);
  assert.deepEqual(accessOf(CITIES.montreal, berri, out, {}, 0).broken, ["Elevator out of service"]);
  assert.equal(reachable(berri, "S4", "S11", out), "no");
  assert.equal(reachable(berri, "S1", "S11", out), "broken");
  assert.equal(reachable(berri, "S1", "S11", []), "yes");
});

test("one platform out of reach is enough for a no", () => {
  const { list: [place] } = placesOf([["S1a", "King Station - Northbound Platform", -79.4, 43.6, ["S1"], 1], ["S1b", "King Station - Southbound Platform", -79.4, 43.6, ["S1"], 2]]);
  assert.deepEqual(place.stepFree, { yes: [], no: ["S1"] });
});

test("elevators only count as checked while the report is recent", () => {
  const { list: [place] } = placesOf([["S1a", "Bathurst Station - Eastbound Platform", -79.4, 43.6, ["S2"], 1]]);
  const feeds = { "/ttc/alerts": { t: 1000, rows: [] } };
  assert.equal(accessOf(CITIES.toronto, place, [], feeds, 1060).checked, 1000);
  assert.equal(accessOf(CITIES.toronto, place, [], feeds, 9000).checked, null);
  assert.equal(accessOf(CITIES.toronto, place, [], {}, 1060).checked, null);
  // An old report of a broken elevator is still worth a warning.
  const out: AlertRow[] = [["lift", "Bathurst: Elevator 3B2L out of service", [], ["S1a"], 0, 0]];
  assert.deepEqual(accessOf(CITIES.toronto, place, out, feeds, 9000).broken, ["Elevator 3B2L out of service"]);
});
