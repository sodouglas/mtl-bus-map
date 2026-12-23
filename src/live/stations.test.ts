import assert from "node:assert/strict";
import { test } from "node:test";
import type { StopRow } from "../../shared/liveTypes.ts";
import { asSigned, cornerKey, cornerOf, lettered, repeats, signOf, stationName, toPlaces, withoutStation } from "./stations.ts";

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

test("a destination gives the sign's number and direction", () => {
  assert.deepEqual(signOf("West - 94A Wellesley towards Ossington Station"), { number: "94A", way: "West" });
  assert.deepEqual(signOf("Yonge-University Line towards Finch Station"), { number: null, way: null });
  assert.deepEqual(signOf("Northcliffe"), { number: null, way: null });
  assert.deepEqual(signOf("EAST - 80B Queensway  towards Mimico GO"), { number: "80B", way: "East" });
  assert.deepEqual(signOf("Ouest destination Station Beaubien"), { number: null, way: "West" });
});

test("a number gets its branch in Toronto and its direction in Montréal", () => {
  const [toronto, montreal] = [{ bound: "bound" }, {}];
  assert.equal(lettered(toronto, { short: "100", mode: "bus" }, "South - 100B Flemingdon Park towards Pape Station via Linkwood"), "100B");
  assert.equal(lettered(toronto, { short: "7", mode: "bus" }, "North - 7 Bathurst towards Steeles"), "7");
  assert.equal(lettered(toronto, { short: "52", mode: "bus" }, "Terminal 3 Only"), "52");
  assert.equal(lettered(montreal, { short: "165", mode: "bus" }, "North towards Station Ville-de-Mont-Royal"), "165N");
  assert.equal(lettered(montreal, { short: "18", mode: "bus" }, "Ouest destination Station Beaubien"), "18W");
  assert.equal(lettered(montreal, { short: "165", mode: "bus" }, undefined), "165");
  assert.equal(lettered(montreal, { short: "2", mode: "subway" }, "North towards Montmorency"), "2");
});

test("the same name far apart is two stations", () => {
  const far = toPlaces([rows[1], ["S9", "Spadina Station - Northbound Platform", -79.5, 43.7, ["S1"]]], () => true);
  assert.equal(far.list.length, 2);
});

test("stationName keeps names that only look like platforms", () => {
  assert.equal(stationName("York University - Northbound Platform"), "York University");
  assert.equal(stationName("Berri-UQAM"), "Berri-UQAM");
});

test("a stop's name loses only its station", () => {
  assert.equal(withoutStation("College St at Queens Park (Queen's Park Station)", "Queen's Park"), "College St at Queens Park");
  assert.equal(withoutStation("Station McGill (De Maisonneuve / Robert-Bourassa)", "McGill"), "De Maisonneuve / Robert-Bourassa");
  assert.equal(withoutStation("Yonge St at Empress Ave - North York Centre Station", "North York Centre"), "Yonge St at Empress Ave");
  assert.equal(withoutStation("Station Honoré-Beaugrand / Terminus Nord", "Honoré-Beaugrand"), "Terminus Nord");
  assert.equal(withoutStation("Finch West Station Bus Bay 5", "Finch"), null);
  assert.equal(withoutStation("Station Villa-Maria", "Villa-Maria"), "");
  assert.equal(withoutStation("College St at Bay St", "Queen's Park"), null);
});

test("street stops belong to the station they name, only when it is close", () => {
  const stop = byStop.get("10")!;
  assert.equal(stop.part, byStop.get("S1"));
  assert.equal(stop.short, "");
  assert.deepEqual(byStop.get("S1")!.outside, ["510"]);
  const far = toPlaces([...rows, ["11", "Bathurst St at Spadina Station", -79.44, 43.667, ["7"]]], (id) => id.startsWith("S"));
  assert.equal(far.byStop.get("11")!.part, null);
});

test("two sides of one street are named once", () => {
  const pair = toPlaces([["1", "Sherbrooke / Saint-Denis", -73.57, 45.518, ["24"]], ["2", "Sherbrooke / Saint-Denis", -73.5702, 45.5181, ["24"]], ["3", "Sherbrooke / Saint-Denis", -73.6, 45.55, ["24"]]], () => false).list;
  assert.deepEqual([...repeats(pair)], ["2"]);
});

test("the REM's branches are listed as line A, once", () => {
  const route = (id: string, short: string) => ({ id, short, name: "", mode: "subway" as const, color: "#73a400", lines: [] });
  assert.deepEqual(asSigned([route("RS1", "A4"), route("RS2", "A1"), route("S1", "1")]).map((r) => r.short), ["A", "1"]);
});

test("a Vancouver bus bay belongs to its station, even under a shorter name", () => {
  const { list } = toPlaces([["S1", "Lougheed Town Centre", -122.897, 49.2485, ["S30053"]], ["9", "Lougheed Station @ Bay 4", -122.8972, 49.249, ["6627"]]], (id) => id.startsWith("S"));
  assert.deepEqual([list[1].part?.name, list[1].short], ["Lougheed Town Centre", "Bay 4"]);
});

test("both streets' stops at a corner share one name", () => {
  const stops = ["Dundas St West at Spadina Ave", "Spadina Ave at Dundas St West South Side"].map((name) => ({ name }));
  assert.equal(cornerKey(stops[0]), cornerKey(stops[1]));
  assert.equal(cornerOf(stops[1]), "Spadina Ave at Dundas St West");
  assert.equal(cornerKey({ name: "Southbound Howe St @ Davie St" }), cornerKey({ name: "Westbound Davie St @ Howe St" }));
});
