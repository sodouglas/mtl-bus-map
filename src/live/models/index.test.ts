import assert from "node:assert/strict";
import { test } from "node:test";
import { pieceAt, pieceGeometry, type Vehicle } from "./index.ts";

const train = (v: Vehicle, cars: number) => Array.from({ length: cars }, (_, i) => pieceAt(v, i, cars)).map(({ piece, back }) => `${piece}${back ? "<" : ""}`);

test("a train has a cab at each end, the last one facing backwards", () => {
  assert.deepEqual(train("rocket", 4), ["rocket-cab", "rocket-middle", "rocket-middle", "rocket-cab<"]);
});

test("T-1 cars run in pairs, back to back", () => {
  assert.deepEqual(train("t1", 4), ["t1", "t1<", "t1", "t1<"]);
});

test("MR-73 and Line 5 trains are several units, each with its own cabs", () => {
  assert.deepEqual(train("mr73", 6).map((p) => p.includes("cab")), [true, false, true, true, false, true]);
  assert.deepEqual(train("freedom", 10).filter((p) => p.endsWith("<")).length, 2);
});

test("a bus always faces forwards", () => {
  assert.deepEqual(pieceAt("ttc-bus", 0, 1), { piece: "ttc-bus", back: false });
});

test("every piece fits its unit box, apart from mirrors, bumpers and roof gear", () => {
  for (const [v, cars] of [["rocket", 6], ["t1", 6], ["azur", 9], ["mr73", 6], ["outlook", 5], ["freedom", 10], ["citadis", 4], ["ttc-bus", 1], ["stm-bus", 1]] as [Vehicle, number][]) {
    for (let i = 0; i < 2 && i < cars; i++) {
      const g = pieceGeometry(pieceAt(v, i, cars).piece);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      assert.ok(min.z >= -0.01 && max.z < 1.12, `${v} height ${min.z} to ${max.z}`);
      assert.ok(max.y < 0.56 && min.y > -0.56, `${v} length ${min.y} to ${max.y}`);
      assert.ok(max.x < 0.58, `${v} width ${max.x}`);
      assert.ok(!Array.from(g.getAttribute("position").array).some(Number.isNaN), `${v} has a broken point`);
    }
  }
});
