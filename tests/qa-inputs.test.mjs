// Hostile and damaged input through every import path that does not need a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { CSV_TABLES, importCsv, roomsToCsv, classesToCsv, teachersToCsv, lessonsToCsv, schoolFromJson, schoolToJson } from "../app/data/io.js";
import { validateSchool, validateWeather } from "../app/engine/validate.js";
import { weatherFromHighLow } from "../app/engine/weather.js";
import { evaluatePlan } from "../app/engine/metrics.js";
import { normalPlan, planDay } from "../app/engine/planner.js";
import { ALL_DAYS, SCHOOLS } from "../app/data/index.js";
import { load, save } from "../app/ui/store.js";

const city = SCHOOLS[0].school;
const app = new URL("../app/", import.meta.url);
const toCsv = { rooms: roomsToCsv, classes: classesToCsv, teachers: teachersToCsv, lessons: lessonsToCsv };
let x = 99;
const int = (n) => (x = (x * 48271) % 2147483647) % n;
const JUNK = [undefined, null, 0, -1, 1e308, NaN, 0.5, "", " ", "50", "<img src=x onerror=alert(1)>", "__proto__", "constructor", "বাংলা", "x".repeat(5000), [], {}, [[]], { id: 1 }, true];

test("a school with any one value spoiled is refused, or can still be planned and scored", () => {
  let accepted = 0;
  for (let n = 0; n < 1500; n++) {
    let school = structuredClone(city);
    let node = school, key;
    do { const keys = Object.keys(node); key = keys[int(keys.length)]; if (typeof node[key] !== "object" || node[key] === null || int(6) === 0) break; node = node[key]; } while (true);
    if (int(5) === 0) delete node[key]; else node[key] = JUNK[int(JUNK.length)];
    school = JSON.parse(JSON.stringify(school)); // every way in goes through JSON or CSV
    const checked = validateSchool(school);
    assert.equal(checked.ok, checked.errors.length === 0);
    if (!checked.ok) continue;
    accepted++;
    const plan = accepted % 10 ? normalPlan(school) : planDay(school, ALL_DAYS[3], { outage: false }, { iterations: 500 });
    assert.ok(Number.isFinite(evaluatePlan(school, plan, ALL_DAYS[3], { outage: false }).degreeHours));
  }
  assert.ok(accepted > 20);
});

test("damaged files are refused with a message and never throw", () => {
  const good = schoolToJson(city);
  for (const text of ["", " ", "{", "null", "[]", "5", '"x"', "\0", "[".repeat(100000), '{"__proto__":{"ok":true}}', "a".repeat(3e6), undefined, good.slice(0, -40)]) {
    const read = schoolFromJson(text);
    assert.equal(read.ok, false);
    assert.equal(read.school, null);
    assert.ok(read.errors[0].message);
  }
  assert.equal({}.ok, undefined, "Object.prototype was changed");
  for (const table of CSV_TABLES) {
    const csv = toCsv[table](city[table]);
    for (let n = 0; n < 150; n++) {
      const at = int(csv.length), cut = csv.slice(0, at) + ['"', ",", "\n", "", "\0", ";"][int(6)] + csv.slice(at + int(20));
      const read = importCsv(city, table, cut);
      assert.equal(read.ok, read.school !== null);
      if (!read.ok) assert.ok(read.errors.length);
    }
  }
});

test("names with markup, formulas, quotes, line breaks and Bangla survive both file types", () => {
  const names = ['<script>alert("1")</script>', "=HYPERLINK(1)", "'=1", 'a "b", c;d', "ষষ্ঠ শ্রেণি", "two\nlines", "-5", "😀"];
  const school = structuredClone(city);
  school.rooms.forEach((r, i) => (r.name = names[i % names.length]));
  school.classes.forEach((c, i) => (c.name = names[i % names.length]));
  school.lessons.forEach((l, i) => (l.subject = names[i % names.length]));
  assert.deepEqual(schoolFromJson(schoolToJson(school)).school, school);
  for (const table of CSV_TABLES) assert.deepEqual(importCsv(school, table, toCsv[table](school[table])).school[table], school[table]);
});

test("odd forecasts give usable weather or a clear message", () => {
  const base = { highC: 39, lowC: 28, humidityPct: 60, date: "2026-04-01", latDeg: 23.8, lonDeg: 90.4, utcOffsetH: 6 };
  for (const good of [{}, { humidityPct: 1 }, { humidityPct: 100 }, { highC: 55, lowC: 50, humidityPct: 100 }, { highC: 28 }, { latDeg: 90 }, { latDeg: -90, date: "2026-12-21" }, { lonDeg: 180, utcOffsetH: 14 }, { date: "2028-02-29" }]) {
    const weather = weatherFromHighLow({ ...base, ...good });
    assert.equal(validateWeather(weather).ok, true);
    const score = evaluatePlan(city, normalPlan(city), weather, { outage: false });
    assert.ok(score.cells.every((c) => Number.isFinite(c.feelsC)));
  }
  for (const bad of [{ humidityPct: 0 }, { humidityPct: 101 }, { highC: 102 }, { highC: 20 }, { highC: NaN }, { date: "" }, { date: "2026-02-30" }, { latDeg: 91 }]) {
    assert.throws(() => weatherFromHighLow({ ...base, ...bad }), RangeError);
  }
});

test("a damaged, full or blocked browser store never stops the app", () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const use = (value) => Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
  try {
    for (const school of [0, false, "", "x", [], {}, 5, { ...city, lessons: [] }]) {
      use({ getItem: () => JSON.stringify({ schoolId: "city", school }) });
      const { saved, problem } = load();
      assert.equal(saved.school, null, `kept ${JSON.stringify(school)}`);
      assert.ok(problem);
    }
    for (const raw of ["{", "null", "5", '"x"']) { use({ getItem: () => raw }); assert.equal(load().saved, null); }
    use({ getItem: () => JSON.stringify({ school: city }) });
    assert.deepEqual(load().saved.school, city);
    use({ setItem() { throw new Error("full"); } });
    assert.equal(save({}), false);
    use(undefined);
    assert.equal(load().saved, null);
    assert.equal(save({}), false);
  } finally { if (real) Object.defineProperty(globalThis, "localStorage", real); else delete globalThis.localStorage; }
});

test("the offline list names every file the app loads, and nothing that is missing", async () => {
  const sw = await readFile(new URL("sw.js", app), "utf8");
  const listed = [...sw.match(/FILES = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((f) => f !== "./").sort();
  const onDisk = (await readdir(app, { recursive: true })).map((f) => f.replaceAll("\\", "/")).filter((f) => /\.\w+$/.test(f) && f !== "sw.js").sort();
  assert.deepEqual(listed, onDisk);
});

test("the interface never builds markup from text, and never uses the network", async () => {
  for (const f of await readdir(new URL("ui/", app))) {
    const code = await readFile(new URL(`ui/${f}`, app), "utf8");
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/, f);
  }
  const page = await readFile(new URL("index.html", app), "utf8");
  assert.doesNotMatch(page, /(src|<link[^>]*href)="(https?:)?\/\//);
  for (const m of page.matchAll(/(?:src|href)="([^"#]+)"/g)) if (!m[1].startsWith("https://")) assert.doesNotMatch(m[1], /^\//, "absolute paths break hosting under /shadebell/");
});

test("text contrast of the heat steps and page colours meets WCAG AA", async () => {
  const css = await readFile(new URL("css/app.css", app), "utf8");
  const colour = (name) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const pairs = [["ink", "h0"], ["ink", "h1"], ["ink", "h2"], ["paper", "h3"], ["paper", "h4"], ["ink", "sun"], ["soft", "paper"], ["soft", "leaf"], ["pale", "green"], ["pale", "deep"], ["paper", "green"]];
  for (const [a, b] of pairs) assert.ok(ratio(colour(a), colour(b)) >= 4.5, `${a} on ${b}: ${ratio(colour(a), colour(b)).toFixed(2)}`);
  const steps = ["h0", "h1", "h2", "h3", "h4"].map((s) => light(colour(s)));
  for (let i = 1; i < 5; i++) assert.ok(steps[i] < steps[i - 1] - 0.05, "each heat step must be clearly darker, so the scale works without colour");
});

test("the page does not promise safety", async () => {
  const text = [await readFile(new URL("index.html", app), "utf8"), ...(await Promise.all((await readdir(new URL("ui/", app))).map((f) => readFile(new URL(`ui/${f}`, app), "utf8"))))].join("\n");
  assert.doesNotMatch(text, /heat is fine|can stay open|nothing needs to change|keeps? (students|children) safe|is safe\b|only (the )?hot lessons/i);
  for (const must of ["not a safe line for children", "not medical advice", "not permission to open", "near the limit"]) assert.ok(text.includes(must), must);
});
