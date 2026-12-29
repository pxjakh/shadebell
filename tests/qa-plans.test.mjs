// Adversarial checks on the plans. The rule checker and the school maker below were written from
// docs/CONTRACTS.md alone and share no code with checkPlan(), so a mistake in one shows up in the other.
// QA_SCALE=10 node --test tests/qa-plans.test.mjs   runs ten times as many schools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPlan, earlierPlan, normalPlan, planDay, shortDayPlan } from "../app/engine/planner.js";
import { evaluatePlan } from "../app/engine/metrics.js";
import { explainMoves } from "../app/engine/explain.js";
import { validateSchool } from "../app/engine/validate.js";
import { ALL_DAYS, SCHOOLS } from "../app/data/index.js";
import { generateSchool } from "../scripts/generate-school.mjs";

const SCALE = Number(process.env.QA_SCALE ?? 1);
const OFF = { outage: false, start: 0, end: 0 };

/** Every broken rule in a plan, as a sorted list of codes. */
export function rulesBroken(school, plan, power) {
  const { periodMin: P, earliestStart: E, latestEnd: Z, maxRun, maxGap } = school.settings;
  const find = (list, id) => list.find((x) => x.id === id);
  const broken = [];
  const held = [];
  for (const lesson of school.lessons) {
    const mine = plan.assignments.filter((a) => a.lessonId === lesson.id);
    if (mine.length !== 1) { broken.push("missing"); continue; }
    if (mine[0].held) held.push({ lesson, s: mine[0].start, room: find(school.rooms, mine[0].roomId) });
  }
  if (plan.assignments.some((a) => !find(school.lessons, a.lessonId))) broken.push("missing");
  for (const { lesson, s, room } of held) {
    if (!room) { broken.push("missing"); continue; }
    if (find(school.classes, lesson.classId).size > room.capacity) broken.push("capacity");
    if (lesson.needsKind !== null && lesson.needsKind !== room.kind) broken.push("kind");
    const dark = power.outage && s < power.end && s + P > power.start;
    if (lesson.needsPower && (dark || !room.power)) broken.push("power");
    if (lesson.fixed && s !== lesson.start) broken.push("fixed-moved");
    if (!Number.isInteger((s - E) / P)) broken.push("off-grid");
    if (s < E || s + P > Z) broken.push("outside-day");
  }
  for (let i = 0; i < held.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = held[i], b = held[j];
      if (Math.abs(a.s - b.s) >= P) continue;
      if (a.room === b.room) broken.push("room-clash");
      if (a.lesson.teacherId === b.lesson.teacherId) broken.push("teacher-clash");
      if (a.lesson.classId === b.lesson.classId) broken.push("class-clash");
    }
  }
  // Walk each class's day minute by minute in periods: L = lesson, x = cancelled lesson, . = free.
  for (const c of school.classes) {
    let day = "";
    for (let t = E - P; t <= E + 40 * P; t += P) { // also past the end of the day, where a broken plan may put lessons
      const here = (a) => find(school.lessons, a.lessonId)?.classId === c.id && a.start === t;
      day += plan.assignments.some((a) => here(a) && a.held) ? "L" : plan.assignments.some(here) ? "x" : ".";
    }
    if (day.includes("L".repeat(maxRun + 1))) broken.push("run-too-long");
    const inside = day.slice(day.indexOf("L"), day.lastIndexOf("L") + 1);
    if (inside.includes(".".repeat(maxGap + 1))) broken.push("gap-too-long");
  }
  return [...new Set(broken)].sort();
}

function dice(seed) {
  let x = (seed + 1) * 48271 % 2147483647;
  const next = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const int = (a, b) => a + Math.floor(next() * (b - a + 1));
  return { int, yes: (p) => next() < p, pick: (l) => l[int(0, l.length - 1)] };
}

/** Awkward but legal schools: odd bell times, tight or loose rules, few rooms, many fixed or powered lessons. */
export function awkwardSchool(seed) {
  const d = dice(seed);
  for (let go = 0; go < 500; go++) {
    const periodMin = d.pick([30, 35, 40, 45, 50, 60, 90]);
    const earliestStart = d.pick([360, 405, 427, 480]);
    const slots = d.int(3, Math.min(16, Math.floor((1080 - earliestStart) / periodMin)));
    const settings = { periodMin, earliestStart, latestEnd: earliestStart + slots * periodMin + d.pick([0, 0, 7]), maxRun: d.int(1, 5), maxGap: d.int(0, 3), hotLimitC: d.pick([32, 36, 39.4, 39.4, 42]), severeLimitC: 46 };
    const classes = Array.from({ length: d.int(1, 6) }, (_, i) => ({ id: `c${i}`, name: `Class ${i}`, size: d.int(1, 60), ageNote: "" }));
    const rooms = Array.from({ length: d.int(1, classes.length + 2) }, (_, i) => {
      const out = d.yes(0.15);
      return { id: `r${i}`, name: `Room ${i}`, type: out ? "outdoor-shade" : d.pick(["metal-roof", "concrete-top-floor", "concrete-ground-floor", "thatch-or-insulated"]), vent: d.pick(["low", "medium", "high"]), shade: d.int(0, 10) / 10, capacity: d.int(30, 70), fans: d.yes(0.5), power: d.yes(0.7), kind: out ? "outdoor" : d.pick(["classroom", "classroom", "lab", "hall"]), calibrationC: d.pick([0, 0, 0, -2, 3]) };
    });
    const teachers = Array.from({ length: d.int(1, classes.length + 1) }, (_, i) => ({ id: `t${i}`, name: `Teacher ${i}` }));
    const manyFixed = d.yes(0.2) ? 0.8 : 0.1, manyPowered = d.yes(0.2) ? 0.8 : 0.15;
    const lessons = [];
    for (const c of classes) {
      const want = d.int(1, Math.min(6, slots));
      const from = d.int(0, slots - want);
      for (let s = from; s < from + want; s++) {
        if (d.yes(0.15)) continue;
        const room = d.pick(rooms);
        lessons.push({ id: `l${lessons.length}`, classId: c.id, teacherId: d.pick(teachers).id, subject: "Maths", start: earliestStart + s * periodMin, roomId: room.id, needsPower: room.power && d.yes(manyPowered), active: d.yes(0.1), fixed: d.yes(manyFixed), needsKind: room.kind !== "classroom" && d.yes(0.4) ? room.kind : null });
      }
    }
    // Drop lessons that clash, then keep the school only if what is left is legal.
    const kept = lessons.filter((l, i) => !lessons.some((o, j) => j < i && o.start === l.start && (o.roomId === l.roomId || o.teacherId === l.teacherId || o.classId === l.classId)));
    const school = { schemaVersion: 1, name: `Awkward ${seed}`, synthetic: true, note: "", settings, rooms, classes, teachers, lessons: kept };
    if (kept.length && !rulesBroken(school, normalPlan(school), OFF).length) return school;
  }
  throw new Error(`no school for seed ${seed}`);
}

function cutFor(seed) {
  const d = dice(seed + 7777);
  const start = 360 + 15 * d.int(0, 32);
  return d.pick([OFF, { outage: true, start, end: start + 15 * d.int(1, 24) }, { outage: true, start: 0, end: 1440 }]);
}

function inspect(school, weather, power, label) {
  const normal = normalPlan(school, { power }), plan = planDay(school, weather, power);
  assert.deepEqual(rulesBroken(school, plan, power), [], `${label}: rules broken`);
  assert.equal(checkPlan(school, plan, power).ok, true, `${label}: checkPlan disagrees`);
  const was = evaluatePlan(school, normal, weather, power), now = evaluatePlan(school, plan, weather, power);
  assert.ok(now.lessonHoursHeld >= was.lessonHoursHeld - 1e-9, `${label}: fewer lessons held than normal`);
  for (const a of plan.assignments) if (!a.held) assert.ok(school.lessons.find((l) => l.id === a.lessonId).needsPower, `${label}: dropped ${a.lessonId}, which needs no power`);
  if (now.lessonHoursHeld === was.lessonHoursHeld) assert.ok(now.hotStudentHours <= was.hotStudentHours + 1e-9, `${label}: more heat for the same lessons`);

  // The score, added up again by hand from its cells.
  const size = (id) => school.classes.find((c) => c.id === id).size, h = school.settings.periodMin / 60, limit = school.settings.hotLimitC;
  const hot = now.cells.filter((c) => c.held && c.feelsC >= limit);
  assert.ok(Math.abs(now.hotStudentHours - hot.reduce((n, c) => n + size(c.classId) * h, 0)) < 1e-6, `${label}: hot student-hours`);
  assert.ok(Math.abs(now.degreeHours - hot.reduce((n, c) => n + size(c.classId) * h * (c.feelsC - limit), 0)) < 1e-6, `${label}: degree-hours`);
  assert.equal(now.cells.length, school.lessons.length);

  // Every lesson is explained, and what is said about heat matches the score.
  const said = explainMoves(school, plan, weather, power);
  assert.equal(said.length, school.lessons.length);
  for (const e of said) {
    const cell = now.cells.find((c) => c.lessonId === e.lessonId);
    assert.ok(e.headline && e.reason, `${label}: empty reason for ${e.lessonId}`);
    assert.ok(!/undefined|NaN|null/.test(e.headline + e.reason), `${label}: ${e.reason}`);
    if (e.held) assert.equal(/still above/.test(e.reason), cell.hot, `${label}: ${e.reason}`);
    if (e.moved && e.after.feelsC - e.before.feelsC >= 0.5) assert.match(e.reason, /hotter/, `${label}: hides that it got hotter`);
  }
  return { plan, now, was };
}

const day = (i) => ALL_DAYS[(i * 7) % ALL_DAYS.length];

test("independent checker finds nothing wrong on awkward schools, days and power cuts", () => {
  for (let i = 0; i < 90 * SCALE; i++) {
    const school = awkwardSchool(i);
    assert.equal(validateSchool(school).ok, true);
    inspect(school, day(i), cutFor(i), `awkward ${i}`);
  }
});

test("independent checker finds nothing wrong on generated and sample schools", () => {
  for (let i = 0; i < 10 * SCALE; i++) inspect(generateSchool(5000 + i), day(i + 3), cutFor(i), `generated ${i}`);
  SCHOOLS.forEach(({ school }, i) => inspect(school, day(i + 20), { outage: true, start: 720, end: 840 }, school.name));
});

test("the independent checker and checkPlan agree on deliberately broken plans", () => {
  let broken = 0;
  for (let i = 0; i < 1500 * SCALE; i++) {
    const school = awkwardSchool(i % 60), d = dice(i + 31), power = cutFor(i);
    const plan = normalPlan(school);
    for (let n = d.int(1, 3); n > 0; n--) {
      const a = d.pick(plan.assignments), { earliestStart, periodMin } = school.settings;
      if (d.yes(0.7)) a.start = earliestStart + periodMin * d.int(-1, 12);
      if (d.yes(0.5)) a.roomId = d.pick(school.rooms).id;
      if (d.yes(0.1)) plan.assignments.splice(d.int(0, plan.assignments.length - 1), 1);
      if (!plan.assignments.length) break;
    }
    const mine = rulesBroken(school, plan, power);
    const theirs = [...new Set(checkPlan(school, plan, power).violations.map((v) => v.code))].sort();
    assert.deepEqual(theirs, mine, `case ${i}`);
    if (mine.length) broken++;
  }
  assert.ok(broken > 1000);
});

test("baselines keep their promises", () => {
  for (let i = 0; i < 40; i++) {
    const school = awkwardSchool(i), power = cutFor(i);
    const first = Math.min(...school.lessons.map((l) => l.start));
    const early = earlierPlan(school, { power }), short = shortDayPlan(school, { start: 480, end: 690, power });
    early.assignments.forEach((a, n) => assert.equal(a.start - school.settings.earliestStart, school.lessons[n].start - first));
    for (const a of short.assignments) if (a.held) assert.ok(a.start >= 480 && a.start + school.settings.periodMin <= 690);
  }
});

const base = () => structuredClone(SCHOOLS[0].school);
const HOT = ALL_DAYS.find((d) => d.date === "2024-04-30");
const extremes = {
  "one lesson, one class, one room": (s) => { s.lessons = [s.lessons[0]]; s.classes = s.classes.filter((c) => c.id === s.lessons[0].classId); s.rooms = s.rooms.filter((r) => r.id === s.lessons[0].roomId); },
  "every lesson fixed": (s) => { for (const l of s.lessons) l.fixed = true; },
  "no electricity anywhere": (s) => { for (const r of s.rooms) r.power = false; },
  "every lesson needs power": (s) => { for (const l of s.lessons) l.needsPower = true; },
  "a day of exactly the normal length": (s) => { s.settings.earliestStart = 540; s.settings.latestEnd = 855; },
  "a class bigger than every room": (s) => { s.classes[0].size = 500; },
  "everyone in one room at one time": (s) => { for (const l of s.lessons) { l.roomId = s.rooms[0].id; l.start = 540; } },
  "no run and no gap allowed": (s) => { s.settings.maxRun = 1; s.settings.maxGap = 0; },
  "every room already corrected by 15 degrees": (s) => { for (const r of s.rooms) r.calibrationC = 15; },
};
for (const [name, spoil] of Object.entries(extremes)) {
  test(`extreme school: ${name}`, () => {
    const school = base();
    spoil(school);
    assert.equal(validateSchool(school).ok, true, JSON.stringify(validateSchool(school).errors[0]));
    for (const power of [OFF, { outage: true, start: 720, end: 840 }, { outage: true, start: 0, end: 1440 }]) {
      const normal = normalPlan(school), began = performance.now();
      const plan = planDay(school, HOT, power);
      assert.ok(performance.now() - began < 20000, "took too long");
      assert.equal(plan.assignments.length, school.lessons.length);
      const score = evaluatePlan(school, plan, HOT, power);
      assert.ok(Number.isFinite(score.hotStudentHours) && Number.isFinite(score.degreeHours));
      if (!rulesBroken(school, normal, OFF).length) assert.deepEqual(rulesBroken(school, plan, power), []);
      for (const e of explainMoves(school, plan, HOT, power)) assert.ok(!/undefined|NaN|null/.test(e.reason), e.reason);
      for (const l of school.lessons) if (l.fixed) assert.equal(plan.assignments.find((a) => a.lessonId === l.id).start, l.start);
    }
  });
}

// Known engine defect, reported to the engine owner. Remove `todo` when explain.js is fixed.
test("a powered lesson that fits in no room is not blamed on a shortened day", { todo: "explain.js gives the wrong reason" }, () => {
  const school = base();
  const lesson = school.lessons.find((l) => l.needsPower);
  school.classes.find((c) => c.id === lesson.classId).size = 500; // no power cut; the class is simply too big
  const plan = planDay(school, HOT, OFF);
  const said = explainMoves(school, plan, HOT, OFF).find((e) => e.lessonId === lesson.id);
  assert.equal(said.held, false);
  assert.doesNotMatch(said.reason, /shortened school day/);
});
