import assert from "node:assert/strict";
import { test } from "node:test";
import { CITIES } from "./cities.ts";
import { conditionOf, hull, nextTurn, shadowOf, skyOf, sunAt, under, type Weather } from "./sky.ts";

const toronto = CITIES.toronto.centre;
const near = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const weather = (text: string): Weather => ({ ...conditionOf(text), temperature: 0, observed: 0 });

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

test("Environment Canada's words become what falls and how much sky is covered", () => {
  assert.equal(weather("Mostly Cloudy").name, "Mostly cloudy");
  const cover = ["Sunny", "Mainly Sunny", "Partly Cloudy", "Mostly Cloudy", "Cloudy"].map((t) => weather(t).cloud);
  assert.deepEqual(cover, [...cover].sort());
  assert.equal(weather("Clear").cloud, 0);
  for (const t of ["Light Rain", "Light Rainshower", "Light Freezing Drizzle", "Heavy Rain", "Thunderstorm", "Thunderstorm with light rainshowers"]) assert.ok(weather(t).rain > 0 && !weather(t).snow, t);
  for (const t of ["Light Snow", "Snow", "Light Snowshower", "Light Snow and Blowing Snow", "Drifting Snow", "Ice Crystals", "Rain and Snow"]) assert.ok(weather(t).snow > 0 && !weather(t).rain, t);
  for (const t of ["Fog", "Freezing Fog", "Mist", "Haze"]) assert.ok(weather(t).fog > 0 && !weather(t).rain, t);
  assert.ok(weather("Light Snow").snow < weather("Heavy Snow").snow);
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
    for (const text of ["Clear", "Partly Cloudy", "Cloudy", "Fog", "Mist", "Heavy Rain", "Heavy Snow", "Thunderstorm"]) {
      const sky = skyOf({ altitude, azimuth: 200 }, weather(text));
      const day = sky.theme === "light";
      const ground = under(sky, day ? "#e6e6e6" : "#222222", day ? "#e6e6e6" : "#222222");
      const ratio = contrast(ground, sky.text);
      assert.ok(ratio >= 4.5, `sun ${altitude}°, ${text}: ${ratio.toFixed(2)} on ${ground}`);
    }
  }
});

test("clouds dim the day, and only broken cloud casts shadows", () => {
  const noon = { altitude: 40, azimuth: 180 };
  const level = (w: Weather | null) => skyOf(noon, w).wash.reduce((a, b) => a + b);
  assert.ok(level(weather("Cloudy")) < level(weather("Clear")));
  assert.equal(skyOf(noon, weather("Clear")).shadows, 0);
  assert.equal(skyOf(noon, weather("Cloudy")).shadows, 0);
  assert.equal(skyOf(noon, weather("Partly Cloudy")).shadows, 1);
  assert.equal(skyOf({ altitude: -20, azimuth: 0 }, weather("Partly Cloudy")).shadows, 0);
});

test("shadows fall away from the sun, longer as it sinks", () => {
  const [east, north] = shadowOf({ azimuth: 236, altitude: 10 });
  assert.ok(east > 0 && north > 0, "a south-west sun throws shadows north-east");
  near(Math.hypot(...shadowOf({ azimuth: 180, altitude: 45 })), 1, 0.001);
  assert.ok(Math.hypot(east, north) > 5);
  assert.equal(skyOf({ altitude: -5, azimuth: 240 }, null).cast, 0);
  assert.equal(skyOf({ altitude: 20, azimuth: 180 }, weather("Cloudy")).cast, 0);
});

test("a hull keeps the corners and closes", () => {
  const ring = hull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2], [1, 0]]);
  assert.deepEqual(ring, [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]);
});
