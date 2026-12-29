// Holds what is on screen (day, power, plan, school) and redraws when any of it changes.
import { SCHOOLS, WEATHERS, DEFAULTS } from "../data/index.js";
import { explainMoves } from "../engine/explain.js";
import { byId, h, replace, clock, count, longDate, nextFrame, calm, whole, hours } from "./dom.js";
import { dayPlans, planName, PLAN_IDS, SHORT_DAY } from "./plans.js";
import { load, save } from "./store.js";
import { createBoard, boardTable } from "./board.js";
import { createImpact } from "./impact.js";
import { showDetail } from "./detail.js";
import { showChanges } from "./changes.js";
import { showRooms } from "./rooms.js";
import { createWeather, usable } from "./weather.js";
import { createSchool } from "./school.js";
import { createNotice } from "./notice.js";
import { watchOffline } from "./offline.js";

const root = document.documentElement;
const weatherById = (id) => WEATHERS.find((w) => w.id === id).weather;
const HEAT = weatherById(DEFAULTS.heatWeatherId);
// The mild scenario is the cloudy day with nothing to fix. The warmer 9 May is among the days to choose from.
const MILD = weatherById("dhaka-2024-05-06");

const { saved, problem } = load();
const firstSchool = SCHOOLS.find((s) => s.id === (saved?.schoolId ?? DEFAULTS.schoolId)) ?? SCHOOLS[0];
const state = {
  schoolId: firstSchool.id,
  school: saved?.school ?? firstSchool.school,
  weather: saved?.forecast && usable(saved.forecast) ? saved.forecast : HEAT,
  power: { ...DEFAULTS.power, outage: false },
  planId: "normal",
  rowMode: "rooms",
  roomMode: "typical",
  picked: null,
};
let edited = !!saved?.school;
let day = null; // plans for the current school, weather and power
let entries = []; // explanations for the plan shown
let ticket = 0;

const view = () => ({ ...state, day, shown: day.get(state.planId) });
const keep = () => {
  const ok = save({ schoolId: state.schoolId, school: edited ? state.school : null, forecast: state.weather.observed ? null : state.weather });
  if (!ok) tell("This browser does not allow saving, so changes last only until you close the page. Use “Save whole school” to keep them.");
};
const tell = (text) => { byId("storage-note").textContent = text; byId("storage-note").hidden = !text; };

// ---- Drawing ----

const board = createBoard(byId("board"), { onSelect: (id) => pick(state.picked === id ? null : id) });
const showImpact = createImpact(byId("impact"));
const showWeather = createWeather(byId("weather-body"), { onWeather: (w) => change({ weather: w }), onForecast: (w) => { change({ weather: w }); byId("today").scrollIntoView({ behavior: calm() ? "auto" : "smooth" }); } });
const showNotice = createNotice(byId("print-body"), { onMove: () => change({ planId: "shadebell" }) });
const school = createSchool(byId("school-body"), {
  getWeather: () => state.weather,
  onSample: (id) => { state.schoolId = id; },
  onSchool: (next, ok) => {
    if (!ok) return;
    edited = JSON.stringify(next) !== JSON.stringify(SCHOOLS.find((s) => s.id === state.schoolId).school);
    change({ school: next, picked: null });
  },
});

/** Finding for the headline: what this plan does to this day. */
function finding() {
  const { school: s, planId, weather, power } = state;
  const now = day.get(planId), normal = day.get("normal"), total = s.lessons.length;
  const high = Math.round(Math.max(...weather.hourly.map((x) => x.tempC)));
  const fine = normal.hotLessons === 0 && normal.lostLessons === 0;
  const are = (n) => `${n} of ${count(total, "lesson")} ${n === 1 ? "is" : "are"}`;
  if (fine && (planId === "normal" || planId === "shadebell")) return `On a ${high} °C day, no lesson is above the limit.`;
  if (planId === "short") return `The short day ${now.lostLessons ? `loses ${count(now.lostLessons, "lesson")}` : "keeps every lesson"}${now.hotLessons ? ` and leaves ${now.hotLessons} too hot` : ""}.`;
  if (planId === "earlier") {
    const lost = now.lostLessons ? `, and ${now.lostLessons} without power` : "";
    return now.hotLessons ? `Starting at ${clock(s.settings.earliestStart)} leaves ${now.hotLessons} of ${count(total, "lesson")} too hot${lost}.` : `Starting at ${clock(s.settings.earliestStart)} leaves no lesson above the limit${lost}, but moves everyone.`;
  }
  if (planId === "normal") {
    if (!now.hotLessons) return `No lesson is above the limit, but ${count(now.lostLessons, "lesson")} ${now.lostLessons === 1 ? "has" : "have"} no power.`;
    return now.lostLessons && power.outage
      ? `${are(now.hotLessons)} too hot and ${now.lostLessons} ${now.lostLessons === 1 ? "loses" : "lose"} power.`
      : `On a ${high} °C day, ${are(now.hotLessons)} too hot.`;
  }
  const keptAll = now.lostLessons === 0;
  if (!normal.hotLessons && now.hotLessons) return `${keptAll ? "Every lesson kept" : `${now.lostLessons} not held`}, but moving round the power cut leaves ${now.hotLessons} too hot.`;
  if (!normal.hotLessons) return keptAll ? "Every lesson runs, power cut or not." : `${count(now.lostLessons, "lesson")} still cannot run without power.`;
  if (!now.hotLessons) return keptAll ? "Every lesson kept, none above the limit." : `No lesson above the limit, ${now.lostLessons} not held.`;
  if (now.hotLessons >= normal.hotLessons) {
    const cut = Math.round(100 * (1 - now.score.degreeHours / Math.max(1, normal.score.degreeHours)));
    return `${are(now.hotLessons)} still too hot${cut > 0 ? `, with ${cut}% less heat load` : ""}.`;
  }
  return keptAll ? `Every lesson kept. ${now.hotLessons} too hot instead of ${normal.hotLessons}.` : `${now.hotLessons} too hot instead of ${normal.hotLessons}, ${now.lostLessons} not held.`;
}

function drawControls() {
  const { weather, power, planId, rowMode } = state;
  const press = (id, on) => byId(id).setAttribute("aria-pressed", String(on));
  press("mild", weather.id === MILD.id);
  press("heat", weather.id === HEAT.id);
  const other = weather.id !== MILD.id && weather.id !== HEAT.id;
  byId("other").hidden = !other;
  if (other) byId("other-date").textContent = `${longDate(weather.date)}${weather.observed ? "" : ", forecast"}`;
  press("other", other);
  byId("power").setAttribute("aria-checked", String(power.outage));
  byId("power-hours").hidden = !power.outage;
  byId("power-start").value = String(power.start);
  byId("power-end").value = String(power.end);
  for (const id of PLAN_IDS) press(`plan-${id}`, planId === id);
  byId("plan-earlier-time").textContent = clock(state.school.settings.earliestStart);
  press("rows-rooms", rowMode === "rooms");
  press("rows-classes", rowMode === "classes");
}

function drawToday() {
  const { school: s, weather, planId } = state;
  const normal = day.get("normal"), now = day.get(planId);
  const calmDay = normal.hotLessons === 0 && normal.lostLessons === 0;
  byId("finding").textContent = finding();
  byId("setting").textContent = `${s.name}${s.synthetic ? " (made up)" : ""}. ${weather.observed ? `Real Dhaka weather, ${longDate(weather.date)}${weather.id === HEAT.id ? ", when a court ordered closure" : ""}` : `Forecast for ${longDate(weather.date)}`}.`;
  root.dataset.sky = now.hotLessons || normal.hotLessons ? "hot" : "mild";
  const go = byId("move"), back = byId("back");
  const hadFocus = document.activeElement === go || document.activeElement === back;
  go.hidden = planId === "shadebell" || calmDay;
  back.hidden = planId !== "shadebell" || calmDay;
  byId("calm").hidden = !calmDay;
  if (hadFocus) (go.hidden ? (back.hidden ? byId("plan-shadebell") : back) : go).focus();
  byId("limit-key").textContent = `Corner mark: too hot, ${s.settings.hotLimitC} or more`;
  byId("severe-key").textContent = `${s.settings.severeLimitC} and up`;
}

function drawBelow() {
  const v = view();
  showChanges(byId("changes-body"), v, entries, { onMove: () => { toBoard(); change({ planId: "shadebell" }).then(() => { if (document.activeElement === document.body && !byId("back").hidden) byId("back").focus({ preventScroll: true }); }); }, onPick: (id) => { toBoard(); pick(id); board.focus(id); } });
  drawRooms();
  showWeather(v);
  showNotice(v);
  school.refresh();
  replace(byId("board-table"), boardTable(v));
}
const drawRooms = () => showRooms(byId("rooms-body"), state, state.roomMode, (mode) => {
  state.roomMode = mode;
  drawRooms();
  byId("rooms-body").querySelector('[aria-pressed="true"]').focus();
});
const toBoard = () => byId("today").scrollIntoView({ behavior: calm() ? "auto" : "smooth" });

function pick(id) {
  state.picked = id;
  board.select(id);
  const box = byId("detail");
  const entry = id && entries.find((e) => e.lessonId === id);
  box.hidden = !entry;
  byId("side").classList.toggle("has-detail", !!entry);
  if (entry && matchMedia("(max-width: 1100px)").matches) document.querySelector(".lesson.chosen")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: calm() ? "auto" : "smooth" });
  if (entry) showDetail(box, view(), entry, () => { pick(null); board.focus(id); });
}

// ---- Changing ----

async function change(patch, { animate = true } = {}) {
  const mine = ++ticket;
  root.dataset.ready = "false";
  Object.assign(state, patch);
  if ("weather" in patch || "school" in patch) keep();
  drawControls();
  const next = dayPlans(state.school, state.weather, state.power);
  // A big school takes seconds, and the page cannot answer until the plan is ready.
  if (!next.ready("shadebell") && state.school.lessons.length > 100) byId("finding").textContent = "Trying many timetables. A big school can take a while.";
  // Planning takes about a third of a second, so let the pressed button show first.
  if (!next.ready(state.planId)) await nextFrame();
  if (mine !== ticket) return;
  day = next;
  for (const id of ["normal", "earlier", "short"]) day.get(id);
  const shown = day.get(state.planId);
  entries = explainMoves(state.school, shown.plan, state.weather, state.power);
  drawToday();
  showImpact(view());
  const settled = board.show(view(), { animate });
  if (state.picked) pick(state.school.lessons.some((l) => l.id === state.picked) ? state.picked : null);
  await settled;
  if (mine !== ticket) return;
  drawBelow();
  if (!day.ready("shadebell")) {
    await nextFrame();
    if (mine !== ticket) return;
    day.get("shadebell");
    showImpact(view());
  }
  announce();
  root.dataset.ready = "true";
}

function announce() {
  const { score, hotLessons, lostLessons } = day.get(state.planId);
  byId("live").textContent = `${planName(state.planId, state.school)}. Estimated: ${count(hotLessons, "lesson")} too hot, ${whole(score.hotStudentHours)} hot student-hours, ${hours(score.lessonHoursHeld)} of ${hours(score.lessonHoursScheduled)} lesson hours kept, ${lostLessons} not held, ${score.movedLessons} moved.`;
}

// ---- Controls ----

const on = (id, run) => byId(id).addEventListener("click", run);
on("mild", () => change({ weather: MILD }));
on("heat", () => change({ weather: HEAT }));
on("power", () => change({ power: { ...state.power, outage: !state.power.outage } }));
for (const id of PLAN_IDS) on(`plan-${id}`, () => change({ planId: id }));
on("move", () => change({ planId: "shadebell" }));
on("back", () => change({ planId: "normal" }));
for (const mode of ["rooms", "classes"]) on(`rows-${mode}`, () => change({ rowMode: mode }));

const times = Array.from({ length: 23 }, (_, i) => 360 + i * 30);
const fillTimes = (id, list) => replace(byId(id), list.map((t) => h("option", { value: String(t) }, clock(t))));
fillTimes("power-start", times.slice(0, -1));
fillTimes("power-end", times.slice(1));
const setHours = (moved) => {
  let start = Number(byId("power-start").value), end = Number(byId("power-end").value);
  if (end <= start) { if (moved === "start") end = start + 30; else start = end - 30; }
  change({ power: { ...state.power, start, end } });
};
byId("power-start").addEventListener("change", () => setHours("start"));
byId("power-end").addEventListener("change", () => setHours("end"));
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.picked) { const id = state.picked; pick(null); board.focus(id); }
});
byId("plan-short-time").textContent = `${clock(SHORT_DAY.start)} to ${clock(SHORT_DAY.end)}`;

if (problem) tell(problem);
watchOffline(byId("offline"));
school.set(state.school);
change({}, { animate: false }).then(() => {
  const starts = state.school.lessons.map((l) => l.start);
  if (scrollY < 200) board.scrollToStart(Math.min(...starts));
});
