import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, SCHOOLS, WEATHERS } from "../app/data/index.js";
import { ROOM_TYPE_KEYS, validateSchool } from "../app/engine/validate.js";
import { generateSchool } from "../scripts/generate-school.mjs";
import { checkPlan, normalPlan, planDay, slotGrid } from "../app/engine/planner.js";
import { evaluatePlan } from "../app/engine/metrics.js";
import { ROOM_TYPES } from "../app/engine/roomModel.js";

const NO_OUTAGE = { outage: false, start: 0, end: 0 };
const clean = { ok: true, errors: [], warnings: [] };
const seeds = Array.from({ length: 300 }, (_, i) => i);

/** Own clash check, so these tests do not lean only on the planner's. */
function assertClashFree(school) {
  const { maxRun, maxGap, periodMin } = school.settings;
  const seen = new Set();
  const days = {};
  for (const l of school.lessons) {
    for (const key of [`class ${l.classId}`, `teacher ${l.teacherId}`, `room ${l.roomId}`]) {
      assert.ok(!seen.has(`${key} ${l.start}`), `${school.name}: ${key} twice at ${l.start}`);
      seen.add(`${key} ${l.start}`);
    }
    (days[l.classId] ??= []).push(l.start);
  }
  for (const starts of Object.values(days)) {
    starts.sort((a, b) => a - b);
    let run = 1;
    for (let i = 1; i < starts.length; i++) {
      const gap = (starts[i] - starts[i - 1]) / periodMin - 1;
      assert.ok(gap <= maxGap);
      run = gap ? 1 : run + 1;
      assert.ok(run <= maxRun);
    }
  }
}

test("the room types known to the validator are the room model's", () => {
  assert.deepEqual([...ROOM_TYPE_KEYS].sort(), Object.keys(ROOM_TYPES).sort());
});

test("sample schools are valid, marked as made up, and clash-free", () => {
  for (const { id, label, school } of SCHOOLS) {
    assert.ok(id && label);
    assert.deepEqual(validateSchool(school), clean, id);
    assert.equal(school.synthetic, true);
    assert.match(school.note, /Made-up/);
    assert.ok(school.teachers.every((t) => /^Teacher [A-Z]$/.test(t.name)));
    assertClashFree(school);
    assert.deepEqual(checkPlan(school, normalPlan(school), NO_OUTAGE), { ok: true, violations: [] });
  }
});

test("the city school has the promised mix", () => {
  const { school } = SCHOOLS.find((s) => s.id === DEFAULTS.schoolId);
  const count = (list, test) => list.filter(test).length;
  assert.equal(school.classes.length, 8);
  assert.equal(school.teachers.length, 10);
  assert.ok(school.classes.every((c) => c.size >= 32 && c.size <= 48));
  assert.equal(count(school.rooms, (r) => r.type === "metal-roof"), 3);
  assert.equal(count(school.rooms, (r) => r.type === "concrete-ground-floor" && r.kind === "classroom"), 2);
  assert.equal(school.lessons.length, 48);
  assert.deepEqual([...new Set(school.lessons.map((l) => l.start))].sort((a, b) => a - b), [540, 585, 630, 720, 765, 810]);
  assert.equal(count(school.lessons, (l) => l.needsPower && l.needsKind === "lab"), 4);
  assert.equal(count(school.lessons, (l) => l.active && l.needsKind === "outdoor"), 4);
  assert.equal(count(school.lessons, (l) => l.fixed), 2);
  assert.ok(school.lessons.every((l) => slotGrid(school).includes(l.start)));
  const inCut = school.lessons.filter((l) => l.needsPower && l.start < DEFAULTS.power.end && l.start + 45 > DEFAULTS.power.start);
  assert.equal(inCut.length, 2, "the example power cut hits two ICT lessons");
});

test("generated schools are valid, clash-free, varied and repeatable", () => {
  const shapes = new Set();
  const types = new Set();
  for (const seed of seeds) {
    const school = generateSchool(seed);
    assert.deepEqual(validateSchool(school), clean, `seed ${seed}`);
    assertClashFree(school);
    assert.deepEqual(checkPlan(school, normalPlan(school), NO_OUTAGE), { ok: true, violations: [] }, `seed ${seed}`);
    shapes.add(`${school.classes.length}/${school.rooms.length}/${school.lessons.length}`);
    school.rooms.forEach((r) => types.add(r.type));
    for (const c of school.classes) assert.ok(school.lessons.filter((l) => l.classId === c.id && l.needsPower).length <= 1);
  }
  assert.ok(shapes.size > 40);
  assert.equal(types.size, 5);
  assert.deepEqual(generateSchool(7), generateSchool(7));
  assert.notDeepEqual(generateSchool(7).lessons, generateSchool(8).lessons);
  assert.throws(() => generateSchool("7"), TypeError);
});

test("the planner accepts the default school, days and power cut", () => {
  for (const { school } of SCHOOLS) {
    for (const { weather } of WEATHERS) {
      const plan = planDay(school, weather, DEFAULTS.power);
      assert.deepEqual(checkPlan(school, plan, DEFAULTS.power), { ok: true, violations: [] });
      assert.ok(Number.isFinite(evaluatePlan(school, plan, weather, DEFAULTS.power).hotStudentHours));
    }
  }
});
