// The measurements. Every function here is pure: same arguments, same answer, in any order, on any worker.
import { ALL_DAYS, DEFAULTS, SCHOOLS } from "../app/data/index.js";
import { evaluatePlan } from "../app/engine/metrics.js";
import { checkPlan, earlierPlan, normalPlan, planDay, shortDayPlan } from "../app/engine/planner.js";
import { MODEL_PARAMS, ROOM_TYPES } from "../app/engine/roomModel.js";
import { generateSchool } from "../scripts/generate-school.mjs";

export const CUT = DEFAULTS.power;
export const NO_CUT = { outage: false, start: 0, end: 0 };
export const powerOf = (cut) => (cut ? CUT : NO_CUT);
export const dayOf = (date) => ALL_DAYS.find((d) => d.date === date);
export const EARLIER_START = 405;               // 06:45
export const SHORT = { start: 480, end: 690 };  // 08:00 to 11:30
export const BASELINES = ["normal", "earlier", "short"];
export const PLAN_IDS = [...BASELINES, "shadebell"];

/** `city`, `village`, or `gen-<seed>`. */
export function schoolOf(id) {
  if (id.startsWith("gen-")) return generateSchool(Number(id.slice(4)));
  const found = SCHOOLS.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown school ${id}`);
  return found.school;
}

const withLimit = (school, hotLimitC) => ({ ...school, settings: { ...school.settings, hotLimitC } });
const round = (x) => Math.round(x * 1000) / 1000;

/** A kinder short day than the default: the break is dropped, so more lessons fit before closing. */
export function compactShortDay(school, power) {
  const { periodMin } = school.settings;
  const starts = [...new Set(school.lessons.map((l) => l.start))].sort((a, b) => a - b);
  const plan = shortDayPlan(school, { ...SHORT, power });
  return {
    ...plan, id: "short-no-break",
    assignments: school.lessons.map((l) => {
      const start = SHORT.start + starts.indexOf(l.start) * periodMin;
      return { lessonId: l.id, start, roomId: l.roomId, held: start + periodMin <= SHORT.end };
    }),
  };
}

export function baselinePlans(school, power) {
  return {
    normal: normalPlan(school, { power }),
    earlier: earlierPlan(school, { start: EARLIER_START, power }),
    short: shortDayPlan(school, { ...SHORT, power }),
  };
}

/** The same scorer for every plan. */
export function score(school, plan, weather, power, params) {
  const e = evaluatePlan(school, plan, weather, power, { params });
  const size = new Map(school.classes.map((c) => [c.id, c.size]));
  const hours = school.settings.periodMin / 60;
  let studentHours = 0;
  for (const c of e.cells) if (c.held) studentHours += size.get(c.classId) * hours;
  return {
    hot: round(e.hotStudentHours), deg: round(e.degreeHours), severe: round(e.severeStudentHours),
    held: e.lessonHoursHeld, sched: e.lessonHoursScheduled, students: round(studentHours),
    worst: e.worstClass.hotHours, moved: e.movedLessons, movedPct: round((100 * e.movedLessons * hours) / (e.lessonHoursHeld || 1)), peak: round(e.peakFeelsC ?? 0),
  };
}

/** A school that may only change rooms, or only times. */
export function restrict(school, mode) {
  if (mode === "rooms") return { ...school, lessons: school.lessons.map((l) => ({ ...l, fixed: true })) };
  if (mode === "times") { // each room becomes its own kind, and each lesson asks for the kind of its own room
    return {
      ...school,
      rooms: school.rooms.map((r) => ({ ...r, kind: r.id })),
      lessons: school.lessons.map((l) => ({ ...l, needsKind: l.roomId })),
    };
  }
  return school;
}

const DEFAULT_TYPES = Object.fromEntries(Object.entries(ROOM_TYPES).map(([k, t]) => [k, t]));
const type = (key, field, value) => ({ roomTypes: { [key]: { [field]: value } } });
const airChanges = (f) => ({ airChangesPerH: Object.fromEntries(Object.entries(MODEL_PARAMS.airChangesPerH).map(([k, v]) => [k, v * f])) });

/** One change to the model at a time. Ranges follow docs/RESEARCH.md section 3 where it gives one. */
export const PERTURBATIONS = [
  { id: "metal-gain-2", label: "Metal roof gain 2 °C (default 3)", params: type("metal-roof", "roofGainC", 2) },
  { id: "metal-gain-5", label: "Metal roof gain 5 °C (default 3)", params: type("metal-roof", "roofGainC", 5) },
  { id: "top-gain-1", label: "Top floor gain 1 °C (default 3)", params: type("concrete-top-floor", "roofGainC", 1) },
  { id: "top-gain-5", label: "Top floor gain 5 °C (default 3)", params: type("concrete-top-floor", "roofGainC", 5) },
  { id: "ground-lag-2", label: "Ground floor lag 2 h (default 6)", params: type("concrete-ground-floor", "tauH", 2) },
  { id: "ground-lag-8", label: "Ground floor lag 8 h (default 6)", params: type("concrete-ground-floor", "tauH", 8) },
  { id: "ground-base-plus2", label: "Ground floor 2 °C warmer all day", params: type("concrete-ground-floor", "baseC", 2) },
  { id: "tree-gain-4", label: "Outdoor shade gain 4 °C (default 1)", params: type("outdoor-shade", "roofGainC", 4) },
  { id: "body-32", label: "Body heat 32 W per child (default 57)", params: { childSensibleW: 32 } },
  { id: "body-75", label: "Body heat 75 W per child (default 57)", params: { childSensibleW: 75 } },
  { id: "moisture-62", label: "Breath and sweat moisture on, 62 g/h (default 0)", params: { moistureGPerChildH: 62 } },
  { id: "air-half", label: "Half the air changes", params: airChanges(0.5) },
  { id: "air-double", label: "Double the air changes", params: airChanges(2) },
  { id: "walls-10", label: "Walls take up 10 W/°C per place (default 20)", params: { surfaceWPerKPerPlace: 10 } },
  { id: "walls-30", label: "Walls take up 30 W/°C per place (default 20)", params: { surfaceWPerKPerPlace: 30 } },
  { id: "fan-0", label: "Fans give no benefit (default 1.5 °C)", params: { fanMaxC: 0 } },
  { id: "fan-3", label: "Fans give 3 °C (default 1.5 °C)", params: { fanMaxC: 3 } },
  { id: "fan-early-stop", label: "Fan benefit gone by 35 °C, full to 32 °C (default 38 and 35)", params: { fanFullBelowC: 32, fanZeroAtC: 35 } },
  { id: "activity-0", label: "Physical activity adds 0 °C (default 3)", params: { activityC: 0 } },
  { id: "activity-6", label: "Physical activity adds 6 °C (default 3)", params: { activityC: 6 } },
];

// ---------------------------------------------------------------------------------------------
// Random "true" worlds

export function randomFrom(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform ranges for every model parameter, drawn together. Moisture is only ever added, so worlds lean hotter. */
export const WORLD_RANGES = {
  "metal-roof roofGainC": [2, 5], "metal-roof tauH": [0.25, 1],
  "concrete-top-floor roofGainC": [1.5, 4.5], "concrete-top-floor tauH": [2, 8],
  "concrete-ground-floor roofGainC": [0, 1.5], "concrete-ground-floor tauH": [2, 8],
  "thatch-or-insulated roofGainC": [0, 2], "thatch-or-insulated tauH": [0.5, 3],
  "outdoor-shade roofGainC": [0, 3],
  childSensibleW: [32, 75], surfaceWPerKPerPlace: [10, 30], airChangeFactor: [0.5, 1.5],
  moistureGPerChildH: [0, 62], fanMaxC: [0, 2.5], fanZeroAtC: [35, 40], activityC: [1, 5],
};

/** Every parameter wrong at once; each room also off by its own constant error (normal, sd `roomSd` °C). */
export function drawWorld(school, seed, roomSd) {
  const r = randomFrom(seed * 7919 + 13);
  const v = Object.fromEntries(Object.entries(WORLD_RANGES).map(([k, [lo, hi]]) => [k, lo + r() * (hi - lo)]));
  const roomTypes = {};
  for (const key of Object.keys(DEFAULT_TYPES)) {
    roomTypes[key] = { roofGainC: v[`${key} roofGainC`] };
    if (v[`${key} tauH`]) roomTypes[key].tauH = v[`${key} tauH`];
  }
  const params = {
    roomTypes, ...airChanges(v.airChangeFactor),
    childSensibleW: v.childSensibleW, surfaceWPerKPerPlace: v.surfaceWPerKPerPlace,
    moistureGPerChildH: v.moistureGPerChildH, fanMaxC: v.fanMaxC,
    fanZeroAtC: v.fanZeroAtC, fanFullBelowC: v.fanZeroAtC - 3, activityC: v.activityC,
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const trueSchool = { ...school, rooms: school.rooms.map((x) => ({ ...x, calibrationC: x.calibrationC + roomSd * normal() })) };
  return { params, school: trueSchool };
}

// ---------------------------------------------------------------------------------------------
// Tasks. `kind` picks the function; the rest are plain values, so a task can cross a thread.

const KINDS = {
  /** All plans for one school on one day, planned and scored with the default model. */
  day({ schoolId, date, cut, compact }) {
    const school = schoolOf(schoolId), weather = dayOf(date), power = powerOf(cut);
    const plans = baselinePlans(school, power);
    plans.shadebell = planDay(school, weather, power);
    const plansOut = {}, check = checkPlan(school, plans.shadebell, power);
    const normalOk = checkPlan(school, plans.normal, power).ok;
    for (const id of PLAN_IDS) plansOut[id] = score(school, plans[id], weather, power);
    if (compact) plansOut["short-no-break"] = score(school, compactShortDay(school, power), weather, power);
    return {
      schoolId, date, cut, plans: plansOut, violations: check.violations.length, normalOk,
      fixedMoved: checkPlan(school, plans.earlier, power).violations.filter((v) => v.code === "fixed-moved").length,
      assignments: plans.shadebell.assignments, // used by later stages, not written to results.json
    };
  },
  /** ShadeBell planned and scored with a different limit; baselines scored with it. */
  limit({ schoolId, date, cut, limitC }) {
    const school = withLimit(schoolOf(schoolId), limitC), weather = dayOf(date), power = powerOf(cut);
    const plans = { ...baselinePlans(school, power), shadebell: planDay(school, weather, power) };
    return Object.fromEntries(PLAN_IDS.map((id) => [id, score(school, plans[id], weather, power)]));
  },
  /** The planner with its allowance for model error switched off, scored as usual. */
  noAllowance({ schoolId, date, cut }) {
    const school = schoolOf(schoolId), weather = dayOf(date), power = powerOf(cut);
    const plan = planDay(school, weather, power, { params: { modelErrorC: 0 } });
    return { score: score(school, plan, weather, power), assignments: plan.assignments };
  },
  /** ShadeBell planned with a perturbed model that is also the true one. */
  replan({ schoolId, date, cut, params }) {
    const school = schoolOf(schoolId), weather = dayOf(date), power = powerOf(cut);
    return score(school, planDay(school, weather, power, { params }), weather, power, params);
  },
  ablation({ schoolId, date, cut, mode }) {
    const school = schoolOf(schoolId), weather = dayOf(date), power = powerOf(cut);
    return score(school, planDay(restrict(school, mode), weather, power), weather, power);
  },
  seed({ schoolId, date, cut, seed }) {
    const school = schoolOf(schoolId), weather = dayOf(date), power = powerOf(cut);
    return score(school, planDay(school, weather, power, { seed }), weather, power);
  },
  /** A plan made earlier (or a baseline), scored as if something else had been true. No planning. */
  rescore({ schoolId, date, actualCut, params, limitC, assignments, power }) {
    let school = schoolOf(schoolId);
    if (limitC) school = withLimit(school, limitC);
    const weather = dayOf(date), truePower = power ?? powerOf(actualCut);
    const plans = { ...baselinePlans(school, NO_CUT), shadebell: { id: "shadebell", assignments } };
    // The baselines are made without knowing about the cut; evaluatePlan() takes away what it stops. In ShadeBell's plan, a lesson given up in advance stays given up; one the plan kept is lost if the power is not there.
    return Object.fromEntries(PLAN_IDS.map((id) => [id, score(school, plans[id], weather, truePower, params)]));
  },
  /** Every plan for a set of days, scored in one random world. Returns one row per day. `unguarded` is optional: ShadeBell's plan without the allowance for model error. */
  world({ schoolId, cut, draw, roomSd, days }) {
    const base = schoolOf(schoolId), power = powerOf(cut);
    const { school, params } = drawWorld(base, draw, roomSd);
    const plans = baselinePlans(base, power);
    return days.map(({ date, assignments, unguarded }) => {
      const all = { ...plans, shadebell: { id: "shadebell", assignments } };
      if (unguarded) all.unguarded = { id: "shadebell", assignments: unguarded };
      return Object.fromEntries(Object.keys(all).map((id) => {
        const s = score(school, all[id], dayOf(date), power, params);
        return [id, { hot: s.hot, deg: s.deg, students: s.students }];
      }));
    });
  },
};

export function runTask(task) {
  return KINDS[task.kind](task);
}
