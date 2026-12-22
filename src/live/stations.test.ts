import assert from "node:assert/strict";
import { test } from "node:test";
import type { StopRow } from "../../shared/liveTypes.ts";
import { stationName, toPlaces } from "./stations.ts";

const rows: StopRow[] = [
  ["10", "Spadina Station", -79.404, 43.6672, ["510"]],
  ["S1", "Spadina Station - Northbound Platform", -79.4038, 43.667, ["S1"]],
  ["S2", "Spadina Station - Southbound Platform", -79.404, 43.667, ["S1"]],
  ["S3", "Spadina Station - Eastbound Platform", -79.4055, 43.6673, ["S2"]],
  ["S4", "Dupont Station - Northbound Platform", -79.4069, 43.6747, ["S1"]],
];
const { list, byStop } = toPlaces(rows, (id) => id.startsWith("S"));

test("a station's platforms become one place with every line", () => {
  const spadina = byStop.get("S3")!;
  assert.equal(spadina, byStop.get("S1"));
  assert.equal(spadina.name, "Spadina");
  assert.deepEqual(spadina.routes, ["S1", "S2"]);
  assert.deepEqual(spadina.platforms, ["S1", "S2", "S3"]);
  assert.equal(spadina.dots.length, 2);
  assert.equal(list.length, 3);
});

test("the street stop outside a station stays its own place", () => {
  assert.equal(byStop.get("10")!.station, false);
  assert.equal(byStop.get("10")!.name, "Spadina Station");
});

test("the same name far apart is two stations", () => {
  const far = toPlaces([rows[1], ["S9", "Spadina Station - Northbound Platform", -79.5, 43.7, ["S1"]]], () => true);
  assert.equal(far.list.length, 2);
});

test("stationName keeps names that only look like platforms", () => {
  assert.equal(stationName("York University - Northbound Platform"), "York University");
  assert.equal(stationName("Berri-UQAM"), "Berri-UQAM");
});
