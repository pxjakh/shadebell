import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { slotGrid, normalPlan, earlierPlan, shortDayPlan, planDay, checkPlan } from "../app/engine/planner.js";
import { evaluatePlan } from "../app/engine/metrics.js";
import { feelsLike } from "../app/engine/roomModel.js";
import { explainMoves } from "../app/engine/explain.js";
import { HOT, MILD, CUT, NO_CUT, makeRoom, makeLesson, makeSchool, makeWeather, randomSchool } from "./engine-fixtures.mjs";

const twoRooms = [
  makeRoom({ id: "r0", name: "Tin Block" }),
  makeRoom({ id: "r1", name: "Library", type: "concrete-ground-floor", shade: 0.5 }),
];
const small = (lessons, o = {}) => makeSchool({
  rooms: o.rooms ?? twoRooms,
  classes: o.classes ?? [{ id: "c0", name: "Class 1", size: 40 }, { id: "c1", name: "Class 2", size: 30 }],
  lessons: lessons.map((l, i) => makeLesson({ id: `l${i}`, ...l })), settings: o.settings,
});
const codes = (school, plan, power = NO_CUT) => checkPlan(school, plan, power).violations.map((v) => v.code);
const withPlace = (plan, lessonId, change) => ({
  ...plan, assignments: plan.assignments.map((a) => (a.lessonId === lessonId ? { ...a, ...change } : a)),
});

test("slot grid ends inside the day", () => {
  const g = slotGrid(small([{}]));
  assert.equal(g.length, 13);
  assert.deepEqual([g[0], g[12]], [405, 945]);
});

test("checkPlan finds every kind of violation", () => {
  const day = [
    { start: 495 }, { start: 540 }, { start: 585, needsPower: true }, { start: 675, fixed: true },
    { classId: "c1", teacherId: "t1", roomId: "r1", start: 495 },
  ];
  const s = small(day, { rooms: [...twoRooms,
    makeRoom({ id: "r2", name: "Store", capacity: 10, power: false }), makeRoom({ id: "r3", name: "Annex", power: false })] });
  const n = normalPlan(s);
  assert.deepEqual(codes(s, n), []);
  const only = (plan, code, power) => assert.deepEqual([...new Set(codes(s, plan, power))], [code]);
  only(withPlace(n, "l4", { roomId: "r0" }), "room-clash");
  only(withPlace(n, "l0", { roomId: "r2" }), "capacity");
  only(withPlace(n, "l2", { roomId: "r3" }), "power");
  only(n, "power", { outage: true, start: 600, end: 700 });
  only(withPlace(n, "l3", { start: 720 }), "fixed-moved");
  only(withPlace(n, "l4", { start: 500 }), "off-grid");
  only(withPlace(n, "l4", { start: 360 }), "outside-day");
  only(withPlace(n, "l4", { start: 990 }), "outside-day");
  only(withPlace(n, "l0", { start: 630 }), "run-too-long");
});

test("checkPlan: class, teacher, kind, gap, missing", () => {
  const s = small([
    { start: 495 }, { start: 540, teacherId: "t1", roomId: "r1" }, { start: 495, classId: "c1", teacherId: "t2", roomId: "r1" },
    { start: 540, classId: "c1", teacherId: "t0", roomId: "r0" },
  ], { rooms: [...twoRooms, makeRoom({ id: "r2", kind: "lab" })] });
  const n = normalPlan(s);
  assert.deepEqual(codes(s, n), []);
  assert.deepEqual(codes(s, withPlace(n, "l1", { start: 495, roomId: "r2" })), ["class-clash"]);
  assert.deepEqual(codes(s, withPlace(n, "l3", { start: 495, roomId: "r2" })).sort(), ["class-clash", "teacher-clash"]);
  assert.deepEqual(codes(s, withPlace(n, "l1", { start: 675 })), ["gap-too-long"]);
  assert.deepEqual(codes(s, withPlace(n, "l1", { start: 630 })), []);
  const lab = { ...s, lessons: s.lessons.map((l) => (l.id === "l0" ? { ...l, needsKind: "lab" } : l)) };
  assert.deepEqual(codes(lab, n), ["kind"]);
  assert.deepEqual(codes(s, { ...n, assignments: n.assignments.slice(1) }), ["missing"]);
  assert.deepEqual(codes(s, { ...n, assignments: [...n.assignments, n.assignments[0]] }), ["missing"]);
  assert.deepEqual(codes(s, withPlace(n, "l0", { roomId: "nowhere" })), ["missing"]);
  for (const v of checkPlan(s, withPlace(n, "l1", { start: 720 }), NO_CUT).violations) assert.ok(v.lessonId && v.message.endsWith("."));
});

test("a cancelled lesson is not a clash and its place is not a free slot", () => {
  const s = small([{ start: 495 }, { start: 630, needsPower: true }, { start: 765 }]);
  const cut = { outage: true, start: 600, end: 700 };
  assert.deepEqual(codes(s, normalPlan(s), cut), ["power"]);
  assert.deepEqual(codes(s, normalPlan(s, { power: cut }), cut), []);
});

test("earlier and short baselines", () => {
  const s = small([{ start: 495 }, { start: 540 }, { start: 585, needsPower: true }, { start: 675 }]);
  const e = earlierPlan(s, { start: 405 });
  assert.deepEqual(e.assignments.map((a) => a.start), [405, 450, 495, 585]);
  assert.equal(e.gridOffsetMin, undefined);
  assert.ok(checkPlan(s, e, NO_CUT).ok);
  const odd = earlierPlan(s, { start: 420 });
  assert.equal(odd.gridOffsetMin, 15);
  assert.ok(checkPlan(s, odd, NO_CUT).ok);
  assert.ok(codes(s, { ...odd, gridOffsetMin: undefined }).includes("off-grid"));
  const short = shortDayPlan(s, { start: 480, end: 600 });
  assert.deepEqual(short.assignments.map((a) => a.held), [true, true, false, false]);
  const m = evaluatePlan(s, short, HOT, NO_CUT);
  assert.deepEqual([m.lessonHoursHeld, m.lessonHoursLost, m.keptPct], [1.5, 1.5, 50]);
  const cut = { outage: true, start: 490, end: 500 };
  assert.equal(earlierPlan(s, { start: 405, power: cut }).assignments[2].held, false);
  // Marked or not, a lesson without its power counts as lost.
  assert.deepEqual(evaluatePlan(s, e, HOT, cut), evaluatePlan(s, earlierPlan(s, { start: 405, power: cut }), HOT, cut));
});

test("evaluatePlan agrees with a hand count", () => {
  const s = small([{ start: 675 }, { start: 720, classId: "c1", roomId: "r1" }], { settings: { hotLimitC: 30 } });
  const p = normalPlan(s);
  const m = evaluatePlan(s, p, HOT, NO_CUT);
  const f = s.lessons.map((l, i) => feelsLike(s.rooms[i], [40, 30][i], l.start, 45, HOT, NO_CUT).feelsC);
  assert.equal(m.hotStudentHours, 0.75 * 70);
  assert.ok(Math.abs(m.degreeHours - 0.75 * (40 * (f[0] - 30) + 30 * (f[1] - 30))) < 1e-9);
  assert.equal(m.peakFeelsC, Math.max(...f));
  assert.equal(m.movedLessons, 0);
  assert.deepEqual(m.byClass.c0, { hotHours: 0.75, heldHours: 0.75 });
  assert.equal(m.worstClass.hotHours, 0.75);
});

test("mild day: nothing moves", () => {
  for (let k = 1; k <= 20; k++) {
    const s = randomSchool(k);
    const p = planDay(s, MILD, NO_CUT);
    assert.equal(evaluatePlan(s, p, MILD, NO_CUT).movedLessons, 0);
    assert.deepEqual(p.assignments, normalPlan(s).assignments);
  }
});

test("a day with no hot lesson: nothing moves, however near the limit", () => {
  let near = 0;
  for (let k = 1; k <= 60; k++) {
    const s = randomSchool(k), w = makeWeather({ low: 23, high: 29 + (k % 5), dew: 22 });
    const n = evaluatePlan(s, normalPlan(s), w, NO_CUT);
    if (n.hotStudentHours > 0) continue;
    if (n.peakFeelsC > 38) near++;
    assert.deepEqual(planDay(s, w, NO_CUT).assignments, normalPlan(s).assignments, `school ${k}`);
  }
  assert.ok(near >= 3, `${near} near the limit`);
});

test("planning for model error keeps the hot total and leaves fewer lessons just under the limit", () => {
  let hot = 0, hotOff = 0, near = 0, nearOff = 0;
  const under = (s, p) => evaluatePlan({ ...s, settings: { ...s.settings, hotLimitC: 37.9 } }, p, w, CUT).hotStudentHours;
  const w = makeWeather({ low: 25, high: 35, dew: 24.5 });
  for (let k = 1; k <= 12; k++) {
    const s = randomSchool(k, { classes: 6, lessons: 6, rooms: 8 });
    const on = planDay(s, w, CUT), off = planDay(s, w, CUT, { params: { modelErrorC: 0 } });
    hot += evaluatePlan(s, on, w, CUT).hotStudentHours;
    hotOff += evaluatePlan(s, off, w, CUT).hotStudentHours;
    near += under(s, on);
    nearOff += under(s, off);
  }
  assert.ok(hot <= hotOff * 1.03 + 1, `${hot} vs ${hotOff}`);
  assert.ok(near < nearOff * 0.9, `${near} vs ${nearOff}`);
});

test("same plan in every JavaScript engine: rounded scores and no engine-dependent maths in the planner", () => {
  // Node and Chromium were compared directly (docs/MODEL.md); this guards the two rules that make them agree.
  const source = readFileSync(new URL("../app/engine/planner.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /Math\.(exp|expm1|log\w*|pow|sin|cos|tan|a\w+n\w*|\w+h|cbrt|hypot|random)\b/);
  // A disturbance in the last few bits of the weather must not change the plan or its score.
  for (let k = 1; k <= 8; k++) {
    const s = randomSchool(k);
    const nudged = { ...HOT, hourly: HOT.hourly.map((x) => ({ ...x, tempC: x.tempC * (1 + 4e-16 * (x.h % 3)), dewC: x.dewC * (1 - 4e-16) })) };
    const a = planDay(s, HOT, CUT), b = planDay(s, nudged, CUT);
    assert.deepEqual(a, b);
    assert.deepEqual(evaluatePlan(s, a, HOT, CUT), evaluatePlan(s, b, nudged, CUT));
  }
});

test("random schools: always legal, never worse than normal, never drops a lesson that can run", () => {
  const power = [NO_CUT, CUT, { outage: true, start: 540, end: 690 }, { outage: true, start: 0, end: 1440 }];
  const weathers = [HOT, makeWeather({ low: 24, high: 33, dew: 24 }), makeWeather({ low: 30, high: 43, dew: 17 })];
  let better = 0, extraHeld = 0;
  for (let k = 1; k <= 150; k++) {
    const s = randomSchool(k), pw = power[k % 4], w = weathers[k % 3];
    const p = planDay(s, w, pw, { seed: k, iterations: 12000 });
    assert.deepEqual(checkPlan(s, p, pw).violations, [], `school ${k}`);
    const n = evaluatePlan(s, normalPlan(s), w, pw), m = evaluatePlan(s, p, w, pw);
    assert.ok(m.lessonHoursHeld >= n.lessonHoursHeld);
    if (m.lessonHoursHeld === n.lessonHoursHeld) assert.ok(m.hotStudentHours <= n.hotStudentHours + 1e-9, `school ${k}`);
    else extraHeld++;
    if (m.hotStudentHours < n.hotStudentHours) better++;
    p.assignments.forEach((a, i) => assert.ok(a.held || s.lessons[i].needsPower));
    s.lessons.forEach((l, i) => { if (l.fixed) assert.equal(p.assignments[i].start, l.start); });
    assert.ok(p.stats.costEnd <= p.stats.costStart);
  }
  assert.ok(better > 60 && extraHeld > 5, `better ${better}, extra held ${extraHeld}`);
});

test("same input and seed give the same plan, and inputs are not changed", () => {
  for (let k = 1; k <= 10; k++) {
    const s = randomSchool(k), copy = structuredClone(s);
    assert.deepEqual(planDay(s, HOT, CUT, { seed: 7 }), planDay(copy, HOT, CUT, { seed: 7 }));
    assert.deepEqual(s, copy);
  }
});

/** Best (lessons held, hot student-hours) by trying every legal plan. */
function bruteForce(school, weather, power) {
  const grid = slotGrid(school), size = new Map(school.classes.map((c) => [c.id, c.size]));
  const places = school.lessons.map((l) => {
    const list = [];
    for (const start of grid) for (const r of school.rooms) {
      const one = { ...school, lessons: [l] };
      const plan = { id: "x", assignments: [{ lessonId: l.id, start, roomId: r.id, held: true }] };
      if (!checkPlan(one, plan, power).ok) continue;
      const f = feelsLike(r, size.get(l.classId), start, 45, weather, power, { active: l.active }).feelsC;
      list.push({ start, roomId: r.id, held: true, hot: f >= school.settings.hotLimitC ? size.get(l.classId) * 0.75 : 0 });
    }
    list.sort((a, b) => a.hot - b.hot);
    if (l.needsPower) list.push({ start: l.start, roomId: l.roomId, held: false, hot: 0 });
    return list;
  });
  const n = school.lessons.length, chosen = [];
  let best = { lost: Infinity, hot: Infinity };
  const go = (i, lost, hot) => {
    if (lost > best.lost || (lost === best.lost && hot >= best.hot)) return;
    if (i === n) {
      const plan = { id: "x", assignments: chosen.map((c, k) => ({ lessonId: school.lessons[k].id, ...c })) };
      if (checkPlan(school, plan, power).ok) best = { lost, hot };
      return;
    }
    for (const p of places[i]) {
      const clash = p.held && chosen.some((q, k) => q.held && q.start === p.start && (q.roomId === p.roomId ||
        school.lessons[k].classId === school.lessons[i].classId || school.lessons[k].teacherId === school.lessons[i].teacherId));
      if (clash) continue;
      chosen.push(p);
      go(i + 1, lost + (p.held ? 0 : 1), hot + p.hot);
      chosen.pop();
    }
  };
  go(0, 0, 0);
  return best;
}

test("tiny schools: matches exhaustive search on lessons held and hot student-hours", (t) => {
  let gaps = 0, optimal = 0, total = 0, nonTrivial = 0;
  for (let k = 1; k <= 60; k++) {
    const s = randomSchool(k, {
      classes: 2 + (k % 2), lessons: k % 2 ? 2 : 3, rooms: 3, firstSlot: 1,
      settings: { earliestStart: 495, latestEnd: 495 + 45 * 6, maxRun: 2, maxGap: 1 },
    });
    const pw = k % 3 ? { outage: true, start: 540, end: 660 } : NO_CUT;
    const w = k % 5 ? HOT : makeWeather({ low: 26, high: 34, dew: 25 });
    const best = bruteForce(s, w, pw);
    const p = planDay(s, w, pw, { seed: k });
    assert.ok(checkPlan(s, p, pw).ok);
    const m = evaluatePlan(s, p, w, pw);
    assert.equal(Math.round(m.lessonHoursLost / 0.75), best.lost, `school ${k} lost lessons`);
    assert.ok(m.hotStudentHours >= best.hot - 1e-9, "planner cannot beat exhaustive search");
    total += best.hot;
    gaps += m.hotStudentHours - best.hot;
    if (m.hotStudentHours <= best.hot + 1e-9) optimal++;
    if (best.hot > 0) nonTrivial++;
  }
  t.diagnostic(`optimal in ${optimal}/60 (${nonTrivial} with unavoidable heat), total gap ${((100 * gaps) / total).toFixed(3)}%`);
  assert.ok(optimal >= 57 && gaps / total < 0.01);
});

test("power cut: lessons that need power move out of it, or are marked not held", () => {
  const s = small([{ start: 720, needsPower: true, subject: "Computing" }, { start: 765 }]);
  const p = planDay(s, MILD, CUT);
  assert.ok(checkPlan(s, p, CUT).ok);
  assert.ok(p.assignments[0].held && p.assignments[0].start < 720);
  const why = explainMoves(s, p, MILD, CUT).find((e) => e.lessonId === "l0");
  assert.match(why.reason, /power cut \(12:00–16:00\)/);

  const all = { outage: true, start: 0, end: 1440 };
  const q = planDay(s, HOT, all);
  assert.deepEqual(q.assignments.map((a) => a.held), [false, true]);
  assert.ok(checkPlan(s, q, all).ok);
  const lost = explainMoves(s, q, HOT, all)[0];
  assert.equal(lost.lessonId, "l0");
  assert.match(lost.headline, /not held/);
  assert.match(lost.reason, /electricity/);
});

test("power cut: another lesson gives way when the only powered room is busy", () => {
  // Only r0 has power, only before 12:00, and other classes fill it all morning.
  const rooms = [makeRoom({ id: "r0", name: "Lab", kind: "lab" }), makeRoom({ id: "r1", name: "Hall", power: false })];
  const classes = ["c0", "c1", "c2"].map((id, i) => ({ id, name: `Class ${i + 1}`, size: 30 }));
  const s = small([
    { classId: "c0", teacherId: "t0", start: 630, needsPower: true, needsKind: "lab" },
    { classId: "c1", teacherId: "t1", start: 675 },
    { classId: "c2", teacherId: "t2", start: 720, needsPower: true, needsKind: "lab", roomId: "r0" },
  ], { rooms, classes, settings: { earliestStart: 630, latestEnd: 765 } });
  const p = planDay(s, MILD, CUT);
  assert.ok(p.assignments.every((a) => a.held));
  assert.ok(checkPlan(s, p, CUT).ok);
  const gaveWay = explainMoves(s, p, MILD, CUT).find((e) => e.lessonId === "l1");
  assert.match(gaveWay.reason, /gives up its normal place because Class 3 Maths now uses Lab at 11:15/);
});

test("a fixed lesson keeps its time but may change room", () => {
  const s = small([{ start: 675, fixed: true }], { settings: { hotLimitC: 43 } });
  const p = planDay(s, HOT, NO_CUT);
  assert.deepEqual([p.assignments[0].start, p.assignments[0].roomId], [675, "r1"]);
});

test("a broken normal timetable is repaired where possible and never hidden", () => {
  const s = small([{ start: 495 }, { start: 495, classId: "c1", teacherId: "t1" }]);
  assert.ok(!checkPlan(s, normalPlan(s), NO_CUT).ok);
  const p = planDay(s, MILD, NO_CUT);
  assert.ok(checkPlan(s, p, NO_CUT).ok);
  const stuck = small([{ start: 495, fixed: true }, { start: 495, fixed: true, classId: "c1" }]);
  const q = planDay(stuck, MILD, NO_CUT);
  assert.ok(q.assignments.every((a) => a.held));
  assert.ok(codes(stuck, q).includes("teacher-clash"));
});

test("explanations cover every lesson and are honest about heat", () => {
  let hotter = 0;
  for (let k = 1; k <= 40; k++) {
    const s = randomSchool(k), pw = k % 2 ? CUT : NO_CUT;
    for (const p of [planDay(s, HOT, pw, { iterations: 15000 }), normalPlan(s), earlierPlan(s, { start: 420 }), shortDayPlan(s, { start: 480, end: 690 })]) {
      const cells = new Map(evaluatePlan(s, p, HOT, pw).cells.map((c) => [c.lessonId, c]));
      const list = explainMoves(s, p, HOT, pw);
      assert.equal(list.length, s.lessons.length);
      for (const e of list) {
        const c = cells.get(e.lessonId);
        assert.equal(e.held, c.held);
        assert.equal(e.after.feelsC, c.feelsC);
        assert.ok(e.headline.length > 10 && e.reason.length > 10);
        assert.ok(!/undefined|NaN|null/.test(e.headline + e.reason), e.headline + e.reason);
        if (c.hot) assert.match(e.reason, /still above the/);
        if (c.held) assert.equal(/severe heat/.test(e.reason), c.feelsC >= s.settings.severeLimitC);
        const gap = s.settings.hotLimitC - e.before.feelsC;
        if (/too close to rely on/.test(e.reason)) assert.ok(gap > 0 && gap <= 3 && e.moved, e.reason);
        if (e.moved && e.after.feelsC - e.before.feelsC >= 0.5) {
          hotter++;
          assert.match(e.reason, /hotter/);
        }
        if (p.id === "shadebell" && e.moved) assert.doesNotMatch(e.reason, /balanced between classes/, `${k}: ${e.headline} ${e.reason}`);
      }
    }
  }
  assert.ok(hotter > 0);
});

test("full-size school plans quickly and different seeds agree", (t) => {
  const times = [], spread = [];
  for (let k = 1; k <= 6; k++) {
    const s = randomSchool(k, { classes: 8, lessons: 6, rooms: 10 });
    const hot = [];
    for (let seed = 1; seed <= 4; seed++) {
      const t0 = performance.now();
      const p = planDay(s, HOT, CUT, { seed });
      times.push(performance.now() - t0);
      hot.push(evaluatePlan(s, p, HOT, CUT).hotStudentHours);
    }
    spread.push(Math.max(...hot) / Math.min(...hot) - 1);
  }
  times.sort((a, b) => a - b);
  t.diagnostic(`median ${times[12].toFixed(0)} ms, slowest ${times.at(-1).toFixed(0)} ms, seed spread up to ${(100 * Math.max(...spread)).toFixed(2)}%`);
  assert.ok(Math.max(...spread) < 0.08);
  assert.ok(times[12] < 2000, "far slower than the 400 ms target, even for a busy test machine");
});

test("a lesson that is not held gets its true reason", () => {
  const lab = makeRoom({ id: "r2", name: "Lab", kind: "lab", capacity: 45 });
  const reason = (lesson, power, { size = 40, rooms = [...twoRooms, lab], others = [], settings, change } = {}) => {
    const s = small([{ needsPower: true, start: 720, ...lesson }, ...others], { rooms, settings, classes: [{ id: "c0", name: "Class 1", size }, { id: "c1", name: "Class 2", size: 30 }] });
    const plan = change ? change(s) : planDay(s, MILD, power);
    const said = explainMoves(s, plan, MILD, power).find((e) => e.lessonId === "l0");
    assert.equal(said.held, false);
    if (plan.id !== "short") assert.doesNotMatch(said.reason, /shortened/);
    return said.reason;
  };
  const noPower = twoRooms.map((r) => ({ ...r, power: false })), allDay = { outage: true, start: 0, end: 1440 };
  assert.match(reason({}, NO_CUT, { size: 50 }), /50 children, and the largest room has 45 places/);
  assert.match(reason({ needsKind: "lab", roomId: "r2" }, CUT, { size: 50 }), /largest lab has 45 places/);
  assert.match(reason({ needsKind: "hall" }, NO_CUT), /needs a hall, and the school has none/);
  assert.match(reason({}, CUT, { rooms: noPower }), /electricity, and no room big enough for the class has it/);
  assert.match(reason({}, allDay), /leaves no lesson time with power/);
  assert.match(reason({ fixed: true }, CUT), /its time is fixed, and that time falls in the power cut \(12:00–16:00\)\. Free it/);
  // One teacher, one usable time: the other lesson is fixed there.
  const one = { settings: { earliestStart: 675, latestEnd: 765 }, others: [{ start: 675, fixed: true, classId: "c1", roomId: "r1" }] };
  assert.match(reason({}, CUT, one), /outside the power cut \(12:00–16:00\) at a time that keeps to the timetable rules/);
  assert.match(reason({ start: 675, fixed: true }, NO_CUT, { ...one, change: (s) => {
    const p = planDay(s, MILD, NO_CUT);
    return { ...p, assignments: p.assignments.map((a) => ({ ...a, held: a.lessonId !== "l0" })) };
  } }), /at its fixed time/);
  // Other plans.
  assert.match(reason({}, NO_CUT, { change: (s) => shortDayPlan(s, { start: 720, end: 730 }) }), /shortened school day/);
  assert.match(reason({}, CUT, { change: (s) => normalPlan(s, { power: CUT }) }), /falls in the power cut/);
  assert.match(reason({}, NO_CUT, { change: (s) => withPlace(normalPlan(s), "l0", { held: false }) }), /marks this lesson as not held/);
  assert.match(reason({ needsPower: false }, NO_CUT, { change: (s) => withPlace(normalPlan(s), "l0", { roomId: "gone" }) }), /not on the school's list/);
});

/** Several random schools side by side, as one big school. */
function bigSchool(parts) {
  const schools = Array.from({ length: parts }, (_, k) => randomSchool(k + 1, { classes: 8, lessons: 6, rooms: 10 }));
  const all = (key) => schools.flatMap((s, n) => s[key].map((x) => {
    const y = { ...x };
    for (const id of ["id", "classId", "teacherId", "roomId"]) if (id in y) y[id] = `${n}-${y[id]}`;
    return y;
  }));
  return { ...schools[0], rooms: all("rooms"), classes: all("classes"), teachers: all("teachers"), lessons: all("lessons") };
}

test("big schools plan in reasonable time and keep every promise", (t) => {
  // Limits are several times what a laptop needs, so that only a real slowdown fails on a busy machine.
  for (const [parts, limitMs] of [[2, 3000], [7, 8000]]) {
    const s = bigSchool(parts);
    const t0 = performance.now();
    const p = planDay(s, HOT, CUT);
    const ms = performance.now() - t0;
    t.diagnostic(`${s.lessons.length} lessons: ${ms.toFixed(0)} ms`);
    assert.ok(ms < limitMs, `${s.lessons.length} lessons took ${ms.toFixed(0)} ms`);
    assert.deepEqual(checkPlan(s, p, CUT).violations, []);
    const n = evaluatePlan(s, normalPlan(s), HOT, CUT), m = evaluatePlan(s, p, HOT, CUT);
    assert.ok(m.lessonHoursHeld >= n.lessonHoursHeld);
    // Holding a rescued lesson may add its own heat; nothing else may.
    const rescued = m.cells.filter((c, i) => c.held && !n.cells[i].held).reduce((sum, c) => sum + s.classes.find((x) => x.id === c.classId).size * 0.75, 0);
    assert.ok(m.hotStudentHours <= n.hotStudentHours + rescued);
    p.assignments.forEach((a, i) => assert.ok(a.held || s.lessons[i].needsPower));
  }
});
