import test from "node:test";
import assert from "node:assert/strict";
import { heatIndexC, heatIndexF, rhFromDew, heatBand } from "../app/engine/heat.js";
import { ROOM_TYPES, MODEL_PARAMS, roomAirSeries, feelsLike, sunFraction } from "../app/engine/roomModel.js";
import { HOT, MILD, CUT, NO_CUT, makeRoom, makeWeather } from "./engine-fixtures.mjs";

const SLOTS = Array.from({ length: 13 }, (_, k) => 405 + 45 * k);
const feels = (room, size, start, opts, weather = HOT, power = NO_CUT) =>
  feelsLike(makeRoom(room), size, start, 45, weather, power, opts).feelsC;

test("heat index matches the published NWS chart (°F, whole degrees)", () => {
  const chart = [ // [°F, RH %, chart value]
    [80, 40, 80], [80, 90, 86], [82, 60, 84], [84, 100, 103], [86, 90, 105], [88, 70, 100],
    [90, 40, 91], [90, 50, 95], [90, 70, 105], [90, 85, 117], [92, 60, 105], [94, 55, 106],
    [96, 50, 108], [96, 65, 121], [98, 45, 109], [100, 40, 109], [100, 60, 129], [104, 40, 119],
    [106, 45, 130], [108, 40, 130], [110, 40, 136],
  ];
  for (const [t, rh, want] of chart) {
    assert.ok(Math.abs(heatIndexF(t, rh) - want) <= 1, `${t} °F ${rh}%: ${heatIndexF(t, rh)} vs chart ${want}`);
  }
});

test("heat index uses the simple formula when cool and both adjustments when due", () => {
  assert.ok(Math.abs(heatIndexF(70, 50) - (0.5 * (70 + 61 + 2.4 + 4.7) + 70) / 2) < 1e-12);
  const raw = (t, r) => -42.379 + 2.04901523 * t + 10.14333127 * r - 0.22475541 * t * r - 0.00683783 * t * t -
    0.05481717 * r * r + 0.00122874 * t * t * r + 0.00085282 * t * r * r - 0.00000199 * t * t * r * r;
  assert.ok(Math.abs(raw(95, 5) - heatIndexF(95, 5) - 2) < 1e-9);            // (13-5)/4 * sqrt(17/17)
  assert.ok(Math.abs(heatIndexF(82, 95) - raw(82, 95) - 1) < 1e-9);          // (95-85)/10 * (87-82)/5
  assert.ok(Math.abs(heatIndexF(100, 50) - raw(100, 50)) < 1e-9);
  assert.ok(Math.abs(heatIndexC(35, 50) - ((heatIndexF(95, 50) - 32) * 5) / 9) < 1e-9);
});

test("relative humidity from dew point", () => {
  assert.equal(rhFromDew(25, 25), 100);
  assert.ok(Math.abs(rhFromDew(30, 20) - 55.1) < 0.5);
  assert.ok(Math.abs(rhFromDew(35, 26) - 59.8) < 0.7);
  assert.equal(rhFromDew(20, 25), 100);
});

test("heat bands change at the NWS thresholds", () => {
  assert.deepEqual([20, 26.7, 32.2, 39.4, 51.7].map((c) => heatBand(c).key),
    ["comfortable", "caution", "extreme-caution", "danger", "extreme-danger"]);
  assert.equal(heatBand(39.39).key, "extreme-caution");
});

test("room series is periodic, finite, and follows the outdoor air in open shade", () => {
  for (const type of Object.keys(ROOM_TYPES)) {
    const air = roomAirSeries(makeRoom({ type }), HOT);
    assert.equal(air.length, 96);
    assert.ok(air.every(Number.isFinite));
    assert.ok(Math.abs(air[0] - air[95]) < 0.6, `${type} jumps at midnight`);
  }
  const shade = roomAirSeries(makeRoom({ type: "outdoor-shade", shade: 1 }), HOT);
  HOT.hourly.forEach((x) => assert.ok(Math.abs(shade[x.h * 4] - x.tempC) < 1e-9));
  assert.equal(sunFraction(HOT, 100), 0);
  assert.ok(Math.abs(sunFraction(HOT, (HOT.sunrise + HOT.sunset) / 2) - 1) < 1e-9);
});

test("a constant day settles at the hand-worked equilibrium", () => {
  const flat = { ...makeWeather({ low: 30, high: 30, dew: 20 }), sunFactor: 0 };
  for (const type of Object.keys(ROOM_TYPES)) {
    for (const t of roomAirSeries(makeRoom({ type }), flat)) assert.ok(Math.abs(t - 30 - ROOM_TYPES[type].baseC) < 1e-4);
  }
});

test("heavy buildings peak later than metal roofs", () => {
  const peak = (type) => { const a = roomAirSeries(makeRoom({ type }), HOT); return a.indexOf(Math.max(...a)); };
  assert.ok(peak("metal-roof") < peak("concrete-top-floor"));
});

test("the breakdown adds up to feels-like", () => {
  for (const type of Object.keys(ROOM_TYPES)) {
    for (const start of SLOTS) {
      const x = feelsLike(makeRoom({ type, calibrationC: 1.3 }), 40, start, 45, HOT, CUT, { active: true });
      const sum = Object.values(x.parts).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - x.feelsC) < 1e-9);
      assert.ok(x.rh >= 0 && x.rh <= 100);
    }
  }
});

test("model moves the right way on a hot day", () => {
  for (const type of Object.keys(ROOM_TYPES)) {
    for (const start of SLOTS) {
      let last = Infinity;
      for (const shade of [0, 0.25, 0.5, 0.75, 1]) {
        const f = feels({ type, shade }, 40, start);
        assert.ok(f <= last + 1e-9, "more shade must not be hotter");
        last = f;
      }
      last = -Infinity;
      for (const size of [0, 10, 25, 40, 60, 90]) {
        const f = feels({ type }, size, start);
        assert.ok(f >= last - 1e-9, "more people must not be cooler");
        last = f;
      }
      assert.ok(feels({ type, vent: "low" }, 40, start) >= feels({ type, vent: "medium" }, 40, start));
      assert.ok(feels({ type, vent: "medium" }, 40, start) >= feels({ type, vent: "high" }, 40, start));
      assert.ok(feels({ type, capacity: 40 }, 40, start) >= feels({ type, capacity: 80 }, 40, start));
      assert.ok(feels({ type, fans: true }, 40, start) <= feels({ type, fans: false }, 40, start));
      assert.ok(feels({ type, calibrationC: 1 }, 40, start) > feels({ type }, 40, start));
      assert.ok(Math.abs(feels({ type }, 40, start, { active: true }) - feels({ type }, 40, start) - MODEL_PARAMS.activityC) < 1e-9);
      assert.ok(feels({ type }, 40, start, {}, makeWeather({ dew: 27 })) > feels({ type }, 40, start, {}, makeWeather({ dew: 22 })));
      assert.ok(feels({ type }, 40, start, {}, makeWeather({ sunFactor: 0 })) <= feels({ type }, 40, start));
    }
  }
});

test("more shade and fewer people stay no hotter across many climates, up to the NWS formula step", () => {
  // The NWS formula itself steps where it changes branch near 80 °F. Allow for that step only.
  let worst = 0;
  for (let high = 18; high <= 46; high += 1) {
    for (const drop of [6, 12]) for (const dew of [5, 12, 18, 24, 28]) {
      const w = makeWeather({ low: high - drop, high, dew });
      for (const type of ["metal-roof", "concrete-top-floor"]) for (const start of SLOTS) {
        const at = (shade, size) => feels({ type, shade, fans: false }, size, start, {}, w);
        worst = Math.max(worst, at(0.5, 40) - at(0.3, 40), at(0.3, 20) - at(0.3, 40));
      }
    }
  }
  assert.ok(worst < 0.6, `largest reversal ${worst.toFixed(3)} °C`);
});

test("fans fade out near 38 °C and stop without power", () => {
  const at = (o, start, power, w = HOT) => feelsLike(makeRoom(o), 30, start, 45, w, power);
  assert.equal(at({}, 420, NO_CUT, MILD).parts.fanC, -MODEL_PARAMS.fanMaxC);
  assert.ok(at({ power: false }, 420, NO_CUT).fanOn === false);
  assert.equal(at({}, 765, CUT).fanOn, false);
  assert.equal(at({}, 690, CUT).fanOn, false, "a lesson that runs into the cut loses its fan");
  assert.equal(at({}, 675, CUT).fanOn, true, "a lesson ending as the cut starts keeps it");
  const oven = makeWeather({ low: 38, high: 46, dew: 15 });
  assert.equal(at({}, 720, NO_CUT, oven).parts.fanC, 0);
});

test("parameters can be overridden without touching the defaults", () => {
  const room = { type: "metal-roof" };
  const base = feels(room, 40, 720);
  assert.ok(feels(room, 40, 720, { params: { roomTypes: { "metal-roof": { roofGainC: 8 } } } }) > base);
  assert.ok(feels(room, 40, 720, { params: { moistureGPerChildH: 40 } }) > base);
  assert.ok(feels(room, 40, 720, { params: { airChangesPerH: { medium: 30 } } }) < base);
  assert.equal(feels(room, 40, 720), base);
  assert.throws(() => feels({ type: "igloo" }, 40, 720), /Unknown room type/);
});

test("occupied rooms stay inside the ranges measured in studies (docs/RESEARCH.md, R1-R6)", () => {
  const over = (type, shade, start) => {
    const w = HOT, out = roomAirSeries(makeRoom({ type: "outdoor-shade", shade: 1 }), w);
    const i = start / 15;
    return feelsLike(makeRoom({ type, shade, fans: false }), 40, start, 45, w, NO_CUT).airC - (out[i] + 2 * out[i + 1] + out[i + 2]) / 4;
  };
  const day = [480, 525, 570, 615, 660, 705, 750, 795, 840];
  const metal = day.map((t) => over("metal-roof", 0.1, t));
  const mean = metal.reduce((a, b) => a + b) / day.length;
  assert.ok(mean > 2 && mean < 4 && Math.max(...metal) < 6, `metal mean ${mean}`);
  for (const t of [720, 780, 840]) {
    const g = over("concrete-ground-floor", 0.4, t);
    assert.ok(g < -1 && g > -4, `ground floor ${g}`);
    assert.ok(over("metal-roof", 0.1, t) - g < 7);
  }
  const night = roomAirSeries(makeRoom({ type: "concrete-ground-floor" }), HOT);
  assert.ok(night[92] > HOT.hourly[23].tempC);
});
