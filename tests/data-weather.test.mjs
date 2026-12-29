import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildDays, EXTRACT_PATH, OUTPUT_PATH, readOktas, readRows, readTenths, renderExtract, renderModule } from "../scripts/build-weather.mjs";
import { ALL_DAYS, DEFAULTS, DROPPED_DAYS, WEATHERS } from "../app/data/index.js";
import { parseCsv } from "../app/data/csv.js";
import { validateWeather } from "../app/engine/validate.js";
import { isIsoDate, sunTimes, weatherFromHighLow } from "../app/engine/weather.js";
import { heatIndexC, rhFromDew } from "../app/engine/heat.js";

const near = (a, b, tolerance, what = "") => assert.ok(Math.abs(a - b) <= tolerance, `${what} ${a} is not within ${tolerance} of ${b}`);
const extract = await readFile(EXTRACT_PATH, "utf8");

test("the committed weather module matches a rebuild from the committed NOAA extract", async () => {
  const rows = readRows(extract);
  assert.equal(renderModule(buildDays(rows)), await readFile(OUTPUT_PATH, "utf8"));
  assert.equal(renderExtract(rows), extract, "the extract holds only the rows and columns in use");
});

test("an independent reading of the extract gives the same hourly values", () => {
  // Written without the pipeline's own code: naive splitting, no shared helpers.
  const byHour = new Map();
  for (const line of extract.trim().split("\r\n").slice(1)) {
    const utc = line.split(",")[1];
    const [t, d] = [...line.matchAll(/"([+-]\d{4}),(\w)"/g)].slice(0, 2);
    if (t[1] === "+9999" || d[1] === "+9999" || /[2367]/.test(t[2] + d[2])) continue;
    const local = new Date(Date.parse(`${utc}Z`) + 6 * 3600e3).toISOString().slice(0, 13);
    if (!byHour.has(local)) byHour.set(local, []);
    byHour.get(local).push([Number(t[1]) / 10, Number(d[1]) / 10]);
  }
  let compared = 0;
  for (const day of ALL_DAYS) {
    let observed = 0;
    for (const { h, tempC, dewC } of day.hourly) {
      const seen = byHour.get(`${day.date}T${String(h).padStart(2, "0")}`);
      if (!seen) continue;
      observed++;
      compared++;
      near(tempC, seen.reduce((s, x) => s + x[0], 0) / seen.length, 0.006, `${day.date} ${h}`);
      near(dewC, seen.reduce((s, x) => s + x[1], 0) / seen.length, 0.006, `${day.date} ${h}`);
    }
    assert.equal(observed, day.observedHours);
  }
  assert.ok(compared > 800);
});

test("every day is accounted for: kept with at least 20 observed hours, or dropped with a reason", () => {
  assert.equal(ALL_DAYS.length + DROPPED_DAYS.length, 40);
  assert.deepEqual(DROPPED_DAYS.map((d) => d.date), ["2024-04-01", "2024-04-02", "2024-04-03", "2024-05-01", "2024-05-02"]);
  assert.equal(new Set(ALL_DAYS.map((d) => d.date)).size, ALL_DAYS.length);
  for (const day of ALL_DAYS) {
    assert.ok(day.observedHours >= 20, day.date);
    assert.equal(day.observedHours + day.interpolatedHours, 24);
    assert.equal(day.observed, true);
    assert.deepEqual(validateWeather(day), { ok: true, errors: [], warnings: [] }, day.date);
  }
});

test("quality flags, missing values and impossible values are honoured", () => {
  assert.equal(readTenths("+0345,1"), 34.5);
  assert.equal(readTenths("-0012,5"), -1.2);
  for (const bad of ["+9999,9", "+0345,2", "+0345,3", "+0345,6", "+0345,7", "+0999,1", "345,1", "", undefined, "+0345,1,x"]) assert.equal(readTenths(bad), null, String(bad));
  assert.equal(readOktas({ GA1: "04,1,+00457,1,99,9", GA2: "07,1,+03048,1,99,9", GA3: "" }), 7);
  assert.equal(readOktas({ GA1: "", CIG: "22000,1,9,N" }), 0);
  assert.equal(readOktas({ GA1: "", CIG: "99999,9,9,N" }), null);
});

test("short gaps are interpolated and long gaps drop the day", () => {
  const rows = (skip) => Array.from({ length: 72 }, (_, i) => i).filter((i) => !skip.includes(i)).map((i) => ({
    DATE: new Date(Date.UTC(2024, 3, 9, 18 + i)).toISOString().slice(0, 19), // local 10 April 00:00 + i hours
    TMP: `+0${200 + i},1`, DEW: "+0150,1", CIG: "", GA1: "", GA2: "", GA3: "",
  }));
  const short = buildDays(rows([23, 24, 25])).days;
  assert.deepEqual(short.map((d) => d.interpolatedHours), [1, 2, 0]);
  assert.equal(short[0].hourly[23].tempC, 22.3);
  assert.equal(short[1].hourly[1].tempC, 22.5);
  assert.deepEqual(buildDays(rows([30, 31, 32, 33])).days.map((d) => d.date), ["2024-04-10", "2024-04-12"]);
});

test("CSV parsing: quotes, commas, doubled quotes, line breaks, byte-order mark", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"1,2","say ""hi""\nthere"\n\n,\n""\n'), [["a", "b"], ["1,2", 'say "hi"\nthere'], ["", ""], [""]]);
  assert.throws(() => parseCsv('a\n"open'), /line 2/);
});

test("the default days are what the picker says they are", () => {
  const find = (id) => WEATHERS.find((w) => w.id === id).weather;
  const feels = (day, h) => heatIndexC(day.hourly[h].tempC, rhFromDew(day.hourly[h].tempC, day.hourly[h].dewC));
  const schoolMean = (day) => [9, 10, 11, 12, 13, 14].reduce((s, h) => s + feels(day, h), 0) / 6;
  const peak = (day) => Math.max(...day.hourly.map((x) => feels(day, x.h)));
  // The default heat day is the day schools were ordered shut again, one of the two 40 °C days.
  assert.equal(DEFAULTS.heatWeatherId, "dhaka-2024-04-29");
  assert.equal(Math.max(...find(DEFAULTS.heatWeatherId).hourly.map((x) => x.tempC)), Math.max(...ALL_DAYS.flatMap((d) => d.hourly.map((x) => x.tempC))));
  const heat = find("dhaka-2024-04-30");
  for (const day of ALL_DAYS) {
    assert.ok(schoolMean(day) <= schoolMean(heat), day.date);
    assert.ok(peak(day) <= peak(heat), day.date);
  }
  const mild = find(DEFAULTS.mildWeatherId);
  assert.equal(mild.interpolatedHours, 0);
  assert.ok(peak(mild) < 39.4, "the mild day never feels hot outdoors in the shade");
  for (const w of WEATHERS) assert.ok(ALL_DAYS.includes(w.weather) && w.id === w.weather.id && w.label);
});

test("sun times agree with almanac values within two minutes", () => {
  const at = (h, m) => h * 60 + m;
  // 40 N, 105 W (near Boulder, Colorado) at the June solstice.
  const boulder = sunTimes({ date: "2010-06-21", latDeg: 40, lonDeg: -105, utcOffsetH: -6 });
  near(boulder.sunrise, at(5, 31), 2);
  near(boulder.sunset, at(20, 32), 2);
  // Greenwich at the March equinox.
  const greenwich = sunTimes({ date: "2024-03-20", latDeg: 51.4779, lonDeg: 0, utcOffsetH: 0 });
  near(greenwich.sunrise, at(6, 3), 2);
  near(greenwich.sunset, at(18, 14), 2);
  assert.deepEqual(sunTimes({ date: "2024-06-21", latDeg: 80, lonDeg: 0, utcOffsetH: 0 }), { sunrise: 0, sunset: 1440 });
  assert.deepEqual(sunTimes({ date: "2024-12-21", latDeg: 80, lonDeg: 0, utcOffsetH: 0 }), { sunrise: 720, sunset: 720 });
});

test("forecast weather hits the high, the low and the mean humidity", () => {
  const input = { highC: 39, lowC: 28, humidityPct: 60, date: "2024-04-30", latDeg: 23.8, lonDeg: 90.4, utcOffsetH: 6 };
  const w = weatherFromHighLow(input);
  assert.deepEqual(validateWeather(w), { ok: true, errors: [], warnings: [] });
  assert.equal(w.observed, false);
  const temps = w.hourly.map((x) => x.tempC);
  assert.equal(temps[15], 39);
  assert.equal(Math.max(...temps), 39);
  assert.equal(Math.min(...temps), 28);
  near(temps.indexOf(28) * 60, w.sunrise, 30, "coolest hour");
  near(w.hourly.reduce((s, x) => s + rhFromDew(x.tempC, x.dewC), 0) / 24, 60, 1, "mean humidity");
  assert.deepEqual(weatherFromHighLow(input), w);
  for (const humidityPct of [1, 50, 100]) {
    for (const [highC, lowC] of [[30, 30], [45, 20], [5, -5]]) {
      const v = weatherFromHighLow({ highC, lowC, humidityPct, date: "2024-12-31", latDeg: -33 });
      assert.equal(validateWeather(v).ok, true);
      assert.ok(v.hourly.every((x) => x.dewC <= x.tempC));
    }
  }
});

test("forecast weather is close to the observed days it is rebuilt from", () => {
  const errors = ALL_DAYS.map((day) => {
    const temps = day.hourly.map((x) => x.tempC);
    const humidityPct = day.hourly.reduce((s, x) => s + rhFromDew(x.tempC, x.dewC), 0) / 24;
    const w = weatherFromHighLow({ highC: Math.max(...temps), lowC: Math.min(...temps), humidityPct, date: day.date, latDeg: day.latDeg, lonDeg: 90.4, utcOffsetH: 6 });
    return Math.sqrt(w.hourly.reduce((s, x, h) => s + (x.tempC - temps[h]) ** 2, 0) / 24);
  }).sort((a, b) => a - b);
  assert.ok(errors[Math.floor(errors.length / 2)] < 2, `median error ${errors[Math.floor(errors.length / 2)]} °C`);
});

test("forecast input mistakes get a clear message", () => {
  const ok = { highC: 39, lowC: 28, humidityPct: 60, date: "2024-04-30", latDeg: 23.8 };
  const bad = (change, message) => assert.throws(() => weatherFromHighLow({ ...ok, ...change }), (e) => e instanceof RangeError && message.test(e.message));
  bad({ highC: 102 }, /not °F/);
  bad({ lowC: 40 }, /above the high/);
  bad({ humidityPct: 0 }, /Humidity/);
  bad({ highC: "39" }, /must be a number/);
  bad({ highC: NaN }, /must be a number/);
  bad({ date: "2023-02-29" }, /real date/);
  bad({ latDeg: 91 }, /Latitude/);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("1900-02-29"), false);
});
