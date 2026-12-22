import assert from "node:assert/strict";
import { test } from "node:test";
import { endsSmall, movesPanel } from "./swipe.ts";

test("a flick decides, and a slow drag goes to the nearer end", () => {
  assert.equal(endsSmall(0.9, 1), true);
  assert.equal(endsSmall(0.1, -1), false);
  assert.equal(endsSmall(0.4, 0.1), true);
  assert.equal(endsSmall(0.6, 0.1), false);
});

test("the list keeps its own scrolling", () => {
  assert.equal(movesPanel(0, -5, false, false, false), false, "open, swiping up scrolls the list");
  assert.equal(movesPanel(0, 5, false, true, false), false, "scrolled down, swiping down scrolls back");
  assert.equal(movesPanel(0, 5, false, false, false), true, "at the top, swiping down folds");
  assert.equal(movesPanel(0, 5, false, true, true), true, "the grip always folds");
  assert.equal(movesPanel(0, -5, true, false, false), true, "folded, swiping up opens");
  assert.equal(movesPanel(9, 5, true, false, false), false, "sideways does nothing");
});
