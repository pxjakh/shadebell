import test from "node:test";
import assert from "node:assert/strict";
import { SCHOOLS, WEATHERS } from "../app/data/index.js";
import { LIMITS, validateSchool, validateWeather } from "../app/engine/validate.js";

const SCHOOL = SCHOOLS[0].school;
const WEATHER = WEATHERS[0].weather;
const edit = (base, change) => {
  const copy = structuredClone(base);
  change(copy);
  return copy;
};
const has = (list, path, message) =>
  assert.ok(list.some((e) => e.path === path && message.test(e.message)), `no ${message} at "${path}" in ${JSON.stringify(list.slice(0, 5))}`);
const schoolError = (change, path, message) => {
  const r = validateSchool(edit(SCHOOL, change));
  assert.equal(r.ok, false, path);
  has(r.errors, path, message);
};
const schoolWarning = (change, path, message) => {
  const r = validateSchool(edit(SCHOOL, change));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  has(r.warnings, path, message);
};

test("school: missing, malformed and out-of-range values", () => {
  schoolError((s) => delete s.schemaVersion, "schemaVersion", /version nothing/);
  schoolError((s) => (s.name = " "), "name", /empty/);
  schoolError((s) => delete s.settings, "settings", /missing/);
  schoolError((s) => (s.settings.periodMin = 0), "settings.periodMin", /between/);
  schoolError((s) => (s.settings.periodMin = "45"), "settings.periodMin", /must be a number/);
  schoolError((s) => (s.settings.latestEnd = 410), "settings.latestEnd", /before a single lesson/);
  schoolError((s) => (s.settings.hotLimitC = 103), "settings.hotLimitC", /not °F/);
  schoolError((s) => (s.rooms = {}), "rooms", /missing/);
  schoolError((s) => (s.rooms = []), "rooms", /at least one/);
  schoolError((s) => (s.rooms[2] = null), "rooms[2]", /must be an object/);
  schoolError((s) => (s.rooms[0].type = "tin"), "rooms[0].type", /one of metal-roof/);
  schoolError((s) => (s.rooms[0].shade = 40), "rooms[0].shade", /between 0 and 1/);
  schoolError((s) => (s.rooms[0].fans = "yes"), "rooms[0].fans", /true or false/);
  schoolError((s) => (s.rooms[0].capacity = 40.5), "rooms[0].capacity", /whole number/);
  schoolError((s) => (s.classes[0].size = -3), "classes[0].size", /between/);
  schoolError((s) => (s.classes[0].size = NaN), "classes[0].size", /must be a number/);
  schoolError((s) => (s.lessons[0].needsKind = "pool"), "lessons[0].needsKind", /one of null, lab/);
  schoolError((s) => (s.lessons[0].start = 300), "lessons[0].start", /05:00, outside the school day \(06:45 to 16:30\)/);
  schoolError((s) => (s.lessons[0].start = 550), "lessons[0].start", /nearest are 09:00 and 09:45/);
});

test("school: duplicates and unknown references", () => {
  schoolError((s) => (s.rooms[1].id = s.rooms[0].id), "rooms[1].id", /used twice.*rooms\[0\]/);
  schoolError((s) => (s.lessons[5].id = s.lessons[0].id), "lessons[5].id", /used twice/);
  schoolError((s) => (s.lessons[0].roomId = "r99"), "lessons[0].roomId", /no room with the id "r99"/);
  schoolError((s) => (s.lessons[0].teacherId = "x"), "lessons[0].teacherId", /no teacher/);
  schoolError((s) => (s.lessons[0].classId = 6), "lessons[0].classId", /missing/);
  schoolError((s) => (s.teachers[0].id = "toString"), "teachers[0].id", /reserved/);
});

test("school: oversized input", () => {
  schoolError((s) => (s.name = "x".repeat(LIMITS.textLength + 1)), "name", /too long/);
  schoolError((s) => (s.rooms = Array.from({ length: LIMITS.rooms + 1 }, (_, i) => ({ ...s.rooms[0], id: `r${i}` }))), "rooms", /at most 60/);
  schoolError((s) => (s.junk = Array(LIMITS.values + 1).fill(0)), "", /too large/);
  const deep = JSON.parse("[".repeat(5000) + "]".repeat(5000));
  const r = validateSchool({ ...SCHOOL, deep });
  assert.ok(r.errors.some((e) => /nested too deeply/.test(e.message)));
  const many = validateSchool(edit(SCHOOL, (s) => (s.lessons = Array.from({ length: 700 }, () => ({})))));
  assert.equal(many.errors.length, LIMITS.messages + 1);
});

test("prototype pollution keys are rejected at any depth", () => {
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const text = JSON.stringify(SCHOOL).replace('"shade":', `"${key}":{"polluted":true},"shade":`);
    const r = validateSchool(JSON.parse(text));
    assert.equal(r.ok, false);
    has(r.errors, `rooms[0].${key}`, /not allowed/);
  }
  assert.equal({}.polluted, undefined);
  assert.equal(validateWeather(JSON.parse('{"__proto__":{"ok":true}}')).ok, false);
});

test("school: suspicious but usable values are warnings", () => {
  schoolWarning((s) => (s.classes[0].size = 75), "classes[0].size", /more than any room holds \(60\)/);
  schoolWarning((s) => (s.lessons[1].start = s.lessons[0].start), "lessons[1].start", /class "6a" is already booked at 09:00/);
  schoolWarning((s) => (s.lessons[0].needsPower = true, s.rooms[0].power = false), "lessons[0].roomId", /has none/);
  schoolWarning((s) => (s.lessons[0].needsKind = "hall"), "lessons[0].roomId", /kind "hall"/);
  schoolWarning((s) => (s.rooms[0].calibrationC = 9), "rooms[0].calibrationC", /large/);
  schoolWarning((s) => (s.lessons = s.lessons.filter((l) => l.classId !== "9")), "lessons", /class "9" has no lessons/);
});

test("weather problems", () => {
  const error = (change, path, message) => {
    const r = validateWeather(edit(WEATHER, change));
    assert.equal(r.ok, false);
    has(r.errors, path, message);
    return r;
  };
  error((w) => (w.date = "2024-02-30"), "date", /real date/);
  error((w) => w.hourly.pop(), "hourly", /exactly 24 hours, but found 23/);
  error((w) => w.hourly.reverse(), "hourly[0].h", /in order/);
  error((w) => delete w.hourly, "hourly", /missing/);
  error((w) => (w.hourly[3].dewC = null), "hourly[3].dewC", /must be a number/);
  error((w) => (w.sunrise = 1200), "sunset", /before sunrise/);
  error((w) => (w.sunFactor = 90), "sunFactor", /between 0 and 1/);
  const fahrenheit = (w) => w.hourly.forEach((h) => (h.tempC = h.tempC * 1.8 + 32));
  has(error(fahrenheit, "hourly[12].tempC", /not °F/).warnings, "hourly", /looks like Fahrenheit/);
  const damp = validateWeather(edit(WEATHER, (w) => (w.hourly[5].dewC = w.hourly[5].tempC + 2)));
  assert.equal(damp.ok, true);
  has(damp.warnings, "hourly[5].dewC", /above the air temperature/);
});

test("validators never throw, whatever the JSON", () => {
  const junk = [null, undefined, true, 0, -1, 1e308, "", "__proto__", "x".repeat(300), [], [null], {}, { id: [] }, [[]], JSON.parse('{"__proto__":1}')];
  for (const v of junk) {
    assert.equal(validateSchool(v).ok, false);
    assert.equal(validateWeather(v).ok, false);
  }
  // Replace, in turn, every value of a real file with each kind of junk.
  const visit = (base, validate) => {
    let tried = 0;
    const walk = (node) => {
      for (const key of Object.keys(node)) {
        const old = node[key];
        for (const v of junk) {
          node[key] = v;
          const r = validate(base);
          assert.equal(r.ok, r.errors.length === 0);
          assert.ok([...r.errors, ...r.warnings].every((e) => typeof e.path === "string" && e.message));
          tried++;
        }
        node[key] = old;
        if (old && typeof old === "object") walk(old);
      }
    };
    walk(base);
    return tried;
  };
  const small = structuredClone(SCHOOL);
  small.rooms.length = 2;
  small.classes.length = 1;
  small.lessons.length = 2;
  small.teachers.length = 2;
  assert.ok(visit(small, validateSchool) > 500);
  assert.ok(visit(structuredClone(WEATHER), validateWeather) > 500);
});
