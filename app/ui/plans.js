// Works out the four plans for one day, and remembers recent answers.
import { normalPlan, earlierPlan, shortDayPlan, planDay } from "../engine/planner.js";
import { evaluatePlan } from "../engine/metrics.js";
import { clock } from "./dom.js";

export const PLAN_IDS = ["normal", "earlier", "short", "shadebell"];
export const SHORT_DAY = { start: 480, end: 690 };

export function planName(id, school) {
  if (id === "earlier") return `Start at ${clock(school.settings.earliestStart)}`;
  if (id === "short") return `Short day, ${clock(SHORT_DAY.start)} to ${clock(SHORT_DAY.end)}`;
  return id === "normal" ? "Normal timetable" : "ShadeBell plan";
}

const remembered = new Map();
const KEEP = 24;

const keyOf = (school, weather, power) =>
  JSON.stringify([school, weather.hourly, weather.sunFactor, weather.sunrise, weather.sunset, power.outage ? [power.start, power.end] : 0]);

const make = {
  normal: (school, weather, power) => normalPlan(school, { power }),
  earlier: (school, weather, power) => earlierPlan(school, { start: school.settings.earliestStart, power }),
  short: (school, weather, power) => shortDayPlan(school, { ...SHORT_DAY, power }),
  shadebell: (school, weather, power) => planDay(school, weather, power),
};

/** Prepares one day. get(id) computes on first use; ready(id) says whether it is already known. */
export function dayPlans(school, weather, power) {
  const key = keyOf(school, weather, power);
  let day = remembered.get(key);
  if (day) remembered.delete(key);
  else {
    const results = {};
    day = {
      ready: (id) => id in results,
      get: (id) => (results[id] ??= withScore(make[id](school, weather, power), school, weather, power)),
    };
  }
  remembered.set(key, day);
  if (remembered.size > KEEP) remembered.delete(remembered.keys().next().value);
  return day;
}

function withScore(plan, school, weather, power) {
  const score = evaluatePlan(school, plan, weather, power);
  return { plan, score, hotLessons: score.cells.filter((c) => c.hot).length, lostLessons: score.cells.filter((c) => !c.held).length };
}
