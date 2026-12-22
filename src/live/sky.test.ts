import assert from "node:assert/strict";
import { test } from "node:test";
import { CITIES } from "./cities.ts";
import { conditionOf, nextTurn, skyOf, sunAt, under, type Weather } from "./sky.ts";

const toronto = CITIES.toronto.centre;
const near = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const weather = (code: number, cloud: number): Weather => ({ code, cloud, temperature: 0 });

test("the sun is where it should be", () => {
  // Solar noon at the solstices: 90° − latitude ± 23.44°, due south.
  const winter = sunAt(Date.UTC(2026, 11, 21, 17, 16), toronto);
  near(winter.altitude, 90 - 43.665 - 23.44, 0.3);
  near(winter.azimuth, 180, 1);
  near(sunAt(Date.UTC(2026, 5, 21, 17, 19), toronto).altitude, 90 - 43.665 + 23.44, 0.3);
  assert.ok(sunAt(Date.UTC(2026, 11, 22, 5), toronto).altitude < -60);
  // Morning is in the east, evening in the west.
  assert.ok(sunAt(Date.UTC(2026, 2, 20, 13), toronto).azimuth < 180 && sunAt(Date.UTC(2026, 2, 20, 22), toronto).azimuth > 180);
});

test("sunrise and sunset", () => {
  // At the equinox the day is a little over 12 hours, and sunrise is due east.
  const rise = nextTurn(Date.UTC(2026, 2, 20, 6), toronto);
  const set = nextTurn(rise.ms + 60_000, toronto);
  assert.equal(rise.rises, true);
  assert.equal(set.rises, false);
  near((set.ms - rise.ms) / 3_600_000, 12.15, 0.1);
  near(sunAt(rise.ms, toronto).azimuth, 90, 2);
});

test("weather codes become words and what falls", () => {
  assert.equal(conditionOf(weather(0, 0.05)).name, "Clear");
  assert.equal(conditionOf(weather(3, 1)).name, "Overcast");
  assert.equal(conditionOf(weather(45, 1)).fog, 1);
  for (const code of [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 97, 99]) assert.ok(conditionOf(weather(code, 1)).rain > 0 && !conditionOf(weather(code, 1)).snow, String(code));
  for (const code of [71, 73, 75, 77, 85, 86]) assert.ok(conditionOf(weather(code, 1)).snow > 0 && !conditionOf(weather(code, 1)).rain, String(code));
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("names on the map can be read at any hour, in any weather", () => {
  for (let altitude = -40; altitude <= 70; altitude += 0.5) {
    for (const [code, cloud] of [[0, 0], [2, 0.5], [3, 1], [45, 1], [65, 1], [75, 1], [99, 1]]) {
      const sky = skyOf({ altitude, azimuth: 200 }, weather(code, cloud));
      const day = sky.theme === "light";
      const ground = under(sky, day ? "#e6e6e6" : "#222222", day ? "#e6e6e6" : "#222222");
      const ratio = contrast(ground, sky.text);
      assert.ok(ratio >= 4.5, `sun ${altitude}°, code ${code}: ${ratio.toFixed(2)} on ${ground}`);
    }
  }
});

test("clouds dim the day, and only broken cloud casts shadows", () => {
  const noon = { altitude: 40, azimuth: 180 };
  const level = (w: Weather | null) => skyOf(noon, w).wash.reduce((a, b) => a + b);
  assert.ok(level(weather(3, 1)) < level(weather(0, 0)));
  assert.equal(skyOf(noon, weather(0, 0)).shadows, 0);
  assert.equal(skyOf(noon, weather(3, 1)).shadows, 0);
  assert.equal(skyOf(noon, weather(2, 0.5)).shadows, 1);
  assert.equal(skyOf({ altitude: -20, azimuth: 0 }, weather(2, 0.5)).shadows, 0);
});
