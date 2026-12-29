// Builds the baseline plans and the ShadeBell plan, and checks any plan against the hard rules.
// docs/MODEL.md describes the search in plain English.

import { dayModel, mergeParams } from "./roomModel.js";
import { hasPowerFor } from "./metrics.js";

const hhmm = (m) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;

export function slotGrid(school) {
  const { earliestStart, latestEnd, periodMin } = school.settings;
  const grid = [];
  for (let t = earliestStart; t + periodMin <= latestEnd; t += periodMin) grid.push(t);
  return grid;
}

// ---------------------------------------------------------------------------------------------
// Baselines. Each accepts an optional `power`; lessons that lose their power are then marked
// held:false. Without it they stay held:true and evaluatePlan() still counts them as lost.

function buildBaseline(school, id, label, shift, isHeld, power) {
  const { periodMin } = school.settings;
  const rooms = new Map(school.rooms.map((r) => [r.id, r]));
  const plan = {
    id, label,
    assignments: school.lessons.map((l) => {
      const start = l.start + shift;
      return {
        lessonId: l.id, start, roomId: l.roomId,
        held: isHeld(start) && hasPowerFor(l, rooms.get(l.roomId), start, periodMin, power),
      };
    }),
  };
  if (shift) {
    plan.dayShiftMin = shift;
    // A shift that is not a whole number of periods moves the whole bell schedule off the grid.
    const offset = ((shift % periodMin) + periodMin) % periodMin;
    if (offset) plan.gridOffsetMin = offset;
  }
  return plan;
}

const firstStart = (school) => Math.min(...school.lessons.map((l) => l.start));

export function normalPlan(school, { power } = {}) {
  return buildBaseline(school, "normal", "Normal timetable", 0, () => true, power);
}

/** The whole school day moved so that the first lesson of the day begins at `start`. */
export function earlierPlan(school, { start = school.settings.earliestStart, power } = {}) {
  const shift = school.lessons.length ? start - firstStart(school) : 0;
  return buildBaseline(school, "earlier", `Whole day starts ${hhmm(start)}`, shift, () => true, power);
}

/** The whole day moved to `start`; lessons that would finish after `end` are lost. */
export function shortDayPlan(school, { start = school.settings.earliestStart, end = 690, power } = {}) {
  const shift = school.lessons.length ? start - firstStart(school) : 0;
  const fits = (s) => s + school.settings.periodMin <= end;
  return buildBaseline(school, "short", `Short day ${hhmm(start)}–${hhmm(end)}`, shift, fits, power);
}

// ---------------------------------------------------------------------------------------------
// Checking

/** Every hard-rule violation in a plan. Lessons with held:false only need to be listed. */
export function checkPlan(school, plan, power) {
  const { periodMin, earliestStart, latestEnd, maxRun, maxGap } = school.settings;
  const violations = [];
  const add = (code, lessonId, message) => violations.push({ code, lessonId, message });
  const lessons = new Map(school.lessons.map((l) => [l.id, l]));
  const rooms = new Map(school.rooms.map((r) => [r.id, r]));
  const classes = new Map(school.classes.map((c) => [c.id, c]));
  const teachers = new Map(school.teachers.map((t) => [t.id, t]));
  const nameOf = (l) => `${classes.get(l.classId)?.name ?? l.classId} ${l.subject}`;

  const seen = new Set();
  const held = [], cancelled = [];
  for (const a of plan.assignments) {
    const lesson = lessons.get(a.lessonId);
    if (!lesson) { add("missing", a.lessonId, `The plan lists an unknown lesson "${a.lessonId}".`); continue; }
    if (seen.has(a.lessonId)) { add("missing", a.lessonId, `${nameOf(lesson)} is listed twice.`); continue; }
    seen.add(a.lessonId);
    if (a.held === false) cancelled.push({ lesson, start: a.start });
    else held.push({ lesson, start: a.start, room: rooms.get(a.roomId), roomId: a.roomId });
  }
  for (const l of school.lessons) {
    if (!seen.has(l.id)) add("missing", l.id, `${nameOf(l)} is not in the plan.`);
  }

  for (const { lesson: l, start, room, roomId } of held) {
    const at = `${nameOf(l)} at ${hhmm(start)}`;
    if (!room) { add("missing", l.id, `${at} is in an unknown room "${roomId}".`); continue; }
    const size = classes.get(l.classId)?.size ?? 0;
    if (size > room.capacity) add("capacity", l.id, `${at}: ${size} children do not fit in ${room.name} (${room.capacity} places).`);
    if (l.needsKind && room.kind !== l.needsKind) add("kind", l.id, `${at} needs a room of kind "${l.needsKind}"; ${room.name} is "${room.kind}".`);
    if (l.needsPower && !room.power) add("power", l.id, `${at} needs electricity and ${room.name} has none.`);
    else if (!hasPowerFor(l, room, start, periodMin, power)) add("power", l.id, `${at} needs electricity during the power cut.`);
    if (l.fixed && start !== l.start) add("fixed-moved", l.id, `${nameOf(l)} must stay at ${hhmm(l.start)} but is at ${hhmm(start)}.`);
    const offGrid = (start - earliestStart - (plan.gridOffsetMin || 0)) % periodMin;
    if (offGrid !== 0) add("off-grid", l.id, `${at} does not start on a bell.`);
    if (start < earliestStart || start + periodMin > latestEnd) add("outside-day", l.id, `${at} is outside school hours (${hhmm(earliestStart)}–${hhmm(latestEnd)}).`);
  }

  const clash = (code, keyOf, describe) => {
    const groups = new Map();
    for (const h of held) {
      const key = keyOf(h);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(h);
    }
    for (const list of groups.values()) {
      list.sort((a, b) => a.start - b.start);
      for (let i = 1; i < list.length; i++) {
        for (let j = i - 1; j >= 0; j--) {
          if (list[j].start + periodMin > list[i].start) {
            add(code, list[i].lesson.id, `${describe(list[i])} has both ${nameOf(list[j].lesson)} and ${nameOf(list[i].lesson)} at ${hhmm(list[i].start)}.`);
          }
        }
      }
    }
  };
  clash("room-clash", (h) => h.roomId, (h) => h.room?.name ?? h.roomId);
  clash("teacher-clash", (h) => h.lesson.teacherId, (h) => teachers.get(h.lesson.teacherId)?.name ?? h.lesson.teacherId);
  clash("class-clash", (h) => h.lesson.classId, (h) => classes.get(h.lesson.classId)?.name ?? h.lesson.classId);

  for (const c of school.classes) {
    const day = held.filter((h) => h.lesson.classId === c.id).sort((a, b) => a.start - b.start);
    // The place of a cancelled lesson is not a free slot: the school planned a lesson there.
    const lost = cancelled.filter((h) => h.lesson.classId === c.id);
    let run = 0, runReported = false;
    day.forEach((h, i) => {
      const prev = day[i - 1];
      if (!prev || h.start - prev.start > periodMin) { run = 1; runReported = false; }
      else if (h.start > prev.start) run++;
      if (run > maxRun && !runReported) {
        runReported = true;
        add("run-too-long", h.lesson.id, `${c.name} has more than ${maxRun} lessons in a row at ${hhmm(h.start)}.`);
      }
      if (!prev) return;
      let free = 0;
      for (let t = prev.start + periodMin; t + periodMin <= h.start; t += periodMin) {
        free = lost.some((x) => x.start < t + periodMin && x.start + periodMin > t) ? 0 : free + 1;
        if (free > maxGap) {
          add("gap-too-long", h.lesson.id, `${c.name} waits more than ${maxGap} free slots before ${hhmm(h.start)}.`);
          break;
        }
      }
    });
  }
  return { ok: violations.length === 0, violations };
}

// ---------------------------------------------------------------------------------------------
// The planner

/** Soft costs, in student-hours × °C above the limit. 30 is about one class of 40, 1 °C, one lesson. */
export const PLANNER_WEIGHTS = {
  chanceHot: 10,        // per student-hour × the chance that it is hot, given MODEL_PARAMS.modelErrorC
  classHotSquared: 2,   // per class: (expected hot hours)^2, spreads heat between classes
  worstClassHot: 10,    // per expected hot hour of the worst-off class
  timeChangeC: 1,       // a new time must be worth this many °C to the class (× its student-hours)
  roomChangeC: 0.5,     // a new room must be worth this many °C to the class (× its student-hours)
  earlierFirst: 1.5,    // per slot a class starts before its normal first lesson
  laterLast: 1.5,       // per slot a class finishes after its normal last lesson
  extraFree: 1.5,       // per free slot inside the class day beyond the normal number
  cancelledWait: 500,   // per slot of waiting beyond maxGap that is excused by a cancelled lesson
};

// Exact search order: rule violations, then lost lessons, then hot student-hours, then soft costs.
const RANK = { violation: 1e13, lost: 1e11, hot: 1e6 };
// Gentler prices used while annealing, so the search can pass through worse plans.
const ANNEAL = { violation: 400, lost: 1e11, hot: 10 };

/** e^x from + × ÷ only, so that every JavaScript engine returns the same bits. Used for x <= 0. */
function expSame(x) {
  if (x < -40) return 0;
  const y = x / 1024;
  let e = 1 + y * (1 + (y / 2) * (1 + (y / 3) * (1 + (y / 4) * (1 + y / 5))));
  for (let n = 0; n < 10; n++) e *= e;
  return e;
}

/** Chance that a lesson `over` °C above the limit is truly hot, for a logistic error with this spread. */
function chanceHot(over, sigmaC) {
  if (!(sigmaC > 0)) return over >= 0 ? 1 : 0;
  const e = expSame(-Math.abs(over) / (sigmaC * 0.5513288954217921)); // √3 / π
  return over >= 0 ? 1 / (1 + e) : e / (1 + e);
}

function seededRandom(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function planDay(school, weather, power, opts = {}) {
  const { seed = 1, params } = opts;
  const { periodMin, maxRun, maxGap, hotLimitC } = school.settings;
  const { modelErrorC } = mergeParams(params);
  const W = PLANNER_WEIGHTS;
  const hours = periodMin / 60;
  const grid = slotGrid(school);
  const { lessons, rooms, classes } = school;
  const L = lessons.length, S = grid.length, R = rooms.length, C = classes.length;
  const random = seededRandom(seed);
  const pick = (n) => Math.floor(random() * n);

  // --- Tables: where each lesson may go, and what that place costs ---------------------------
  const roomIndex = new Map(rooms.map((r, i) => [r.id, i]));
  const classIndex = new Map(classes.map((c, i) => [c.id, i]));
  const teacherIds = [...new Set(lessons.map((l) => l.teacherId))];
  const teacherIndex = new Map(teacherIds.map((id, i) => [id, i]));
  const T = teacherIds.length;
  const cls = Int32Array.from(lessons, (l) => classIndex.get(l.classId));
  const tch = Int32Array.from(lessons, (l) => teacherIndex.get(l.teacherId));
  const homeSlot = Int32Array.from(lessons, (l) => grid.indexOf(l.start));
  const homeRoom = Int32Array.from(lessons, (l) => roomIndex.get(l.roomId) ?? -1);

  const allowed = new Uint8Array(L * S * R);
  const hotAt = new Float64Array(L * S * R);     // hot student-hours if the model is right
  const chanceAt = new Float64Array(L * S * R);  // chance of being hot, allowing for model error
  const riskAt = new Float64Array(L * S * R);    // degree-hours, plus the price of that chance
  const softAt = new Float64Array(L * S * R);    // riskAt plus the price of moving
  const rankAt = new Float64Array(L * S * R);
  const exactAt = new Float64Array(L * S * R);   // the same at the exact prices, for polish()
  const at = (i, s, r) => (i * S + s) * R + r;
  const options = lessons.map(() => []);       // allowed places as slot * R + room, coolest first
  const coolRooms = new Int32Array(L * S * R);   // for each lesson and slot, its allowed rooms, coolest first
  const coolCount = new Int32Array(L * S);
  const slotsOf = lessons.map(() => []);

  const model = dayModel(weather, power, params);
  const feelsCache = new Map();
  const feelsOf = lessons.map((l, i) => {
    const size = classes[cls[i]].size;
    const key = `${size}|${!!l.active}`;
    let feels = feelsCache.get(key);
    if (!feels) {
      feels = new Float64Array(S * R);
      for (let s = 0; s < S; s++) {
        for (let r = 0; r < R; r++) feels[s * R + r] = model(rooms[r], size, grid[s], periodMin, l.active).feelsC;
      }
      feelsCache.set(key, feels);
    }
    return feels;
  });
  const feelsAtHome = (i) => (homeSlot[i] >= 0 && homeRoom[i] >= 0 ? feelsOf[i][homeSlot[i] * R + homeRoom[i]] : Infinity);
  // On a day with no hot lesson in the normal timetable, only a power cut is a reason to move anything.
  const sigmaC = lessons.some((_, i) => feelsAtHome(i) >= hotLimitC) ? modelErrorC : 0;
  lessons.forEach((l, i) => {
    const size = classes[cls[i]].size, feels = feelsOf[i];
    for (let s = 0; s < S; s++) {
      let any = false;
      for (let r = 0; r < R; r++) {
        const k = at(i, s, r), over = feels[s * R + r] - hotLimitC, sh = size * hours;
        if (over >= 0) hotAt[k] = sh;
        chanceAt[k] = chanceHot(over, sigmaC);
        riskAt[k] = sh * (Math.max(0, over) + (sigmaC > 0 ? W.chanceHot * chanceAt[k] : 0));
        softAt[k] = riskAt[k];
        if (s !== homeSlot[i]) softAt[k] += W.timeChangeC * size * hours;
        if (r !== homeRoom[i]) softAt[k] += W.roomChangeC * size * hours;
        rankAt[k] = ANNEAL.hot * hotAt[k] + softAt[k];
        exactAt[k] = RANK.hot * hotAt[k] + softAt[k];
        const room = rooms[r];
        if (size <= room.capacity && (!l.needsKind || room.kind === l.needsKind) &&
            hasPowerFor(l, room, grid[s], periodMin, power) && (!l.fixed || s === homeSlot[i])) {
          allowed[k] = 1;
          any = true;
          options[i].push(s * R + r);
        }
      }
      if (any) slotsOf[i].push(s);
    }
    const base = i * S * R;
    options[i].sort((a, b) => rankAt[base + a] - rankAt[base + b] || a - b);
    for (const p of options[i]) {
      const r = p % R, s = (p - r) / R;
      coolRooms[base + s * R + coolCount[i * S + s]++] = r;
    }
  });

  // --- State: slot and room per lesson (-1 = not placed) and who occupies what ----------------
  const slot = new Int32Array(L).fill(-1);
  const room = new Int32Array(L).fill(-1);
  const roomAt = new Int32Array(R * S).fill(-1);
  const teacherAt = new Int32Array(T * S).fill(-1);
  const classAt = new Int32Array(C * S).fill(-1);
  const lessonsOf = classes.map((_, c) => lessons.map((_, i) => i).filter((i) => cls[i] === c));

  const lift = (i) => {
    if (slot[i] < 0) return;
    roomAt[room[i] * S + slot[i]] = -1;
    teacherAt[tch[i] * S + slot[i]] = -1;
    classAt[cls[i] * S + slot[i]] = -1;
    slot[i] = -1;
    room[i] = -1;
  };
  const isFree = (i, s, r) =>
    roomAt[r * S + s] < 0 && teacherAt[tch[i] * S + s] < 0 && classAt[cls[i] * S + s] < 0;
  const put = (i, s, r) => {
    slot[i] = s;
    room[i] = r;
    roomAt[r * S + s] = i;
    teacherAt[tch[i] * S + s] = i;
    classAt[cls[i] * S + s] = i;
  };

  // --- Cost, kept per class so that a move only re-scores the classes it touches --------------
  const normalDay = lessonsOf.map((list) => {
    const s = list.map((i) => homeSlot[i]).filter((x) => x >= 0);
    if (!s.length) return null;
    const first = Math.min(...s), last = Math.max(...s);
    return { first, last, free: last - first + 1 - new Set(s).size };
  });
  const cBad = new Float64Array(C), cLost = new Float64Array(C), cHot = new Float64Array(C);
  const cSoft = new Float64Array(C), cHotHours = new Float64Array(C);
  const cShape = new Float64Array(C); // the part of cSoft that depends only on which slots are used

  const scoreClass = (c) => {
    let hot = 0, soft = 0, lost = 0, hotLessons = 0;
    const list = lessonsOf[c];
    for (let n = 0; n < list.length; n++) {
      const i = list[n];
      if (slot[i] < 0) { lost++; continue; }
      const k = at(i, slot[i], room[i]);
      hot += hotAt[k];
      soft += softAt[k];
      hotLessons += chanceAt[k];
    }
    let bad = 0, excused = 0, first = -1, last = -1, count = 0, run = 0;
    let free = 0, tooLong = 0, strictFree = 0; // free slots since the last lesson
    for (let s = 0; s < S; s++) {
      if (classAt[c * S + s] >= 0) {
        if (first < 0) first = s;
        else {
          bad += tooLong;
          excused += Math.max(0, strictFree - maxGap);
        }
        last = s;
        count++;
        if (++run > maxRun) bad++;
        free = tooLong = strictFree = 0;
      } else {
        run = 0;
        strictFree++;
        let cancelledHere = false;
        if (lost) {
          for (const i of list) if (slot[i] < 0 && homeSlot[i] === s) { cancelledHere = true; break; }
        }
        free = cancelledHere ? 0 : free + 1;
        if (free > maxGap) tooLong++;
      }
    }
    excused = Math.max(0, excused - bad);
    const usual = normalDay[c];
    let shape = W.cancelledWait * excused;
    if (count && usual) {
      const early = W.earlierFirst * Math.max(0, usual.first - first);
      const late = W.laterLast * Math.max(0, last - usual.last);
      const extra = W.extraFree * Math.max(0, last - first + 1 - count - usual.free);
      soft += early;
      soft += late;
      soft += extra;
      shape += early + late + extra;
    }
    cShape[c] = shape;
    const hh = hotLessons * hours;
    cBad[c] = bad;
    cLost[c] = lost;
    cHot[c] = hot;
    cHotHours[c] = hh;
    cSoft[c] = soft + W.classHotSquared * hh * hh + W.cancelledWait * excused;
  };

  const total = (price) => {
    let bad = 0, lost = 0, hot = 0, soft = 0, worst = 0;
    for (let c = 0; c < C; c++) {
      bad += cBad[c];
      lost += cLost[c];
      hot += cHot[c];
      soft += cSoft[c];
      if (cHotHours[c] > worst) worst = cHotHours[c];
    }
    return price.violation * bad + price.lost * lost + price.hot * hot + soft + W.worstClassHot * worst;
  };
  const scoreAll = () => { for (let c = 0; c < C; c++) scoreClass(c); };

  // --- Moves: a list of lessons with new places, applied together or not at all ---------------
  // Fixed arrays with a counter: this runs millions of times and must not allocate.
  const mvL = new Int32Array(L + 40), mvS = new Int32Array(L + 40), mvR = new Int32Array(L + 40);
  const oldS = new Int32Array(L + 40), oldR = new Int32Array(L + 40);
  const inMove = new Int32Array(L); // inMove[i] === moveId when lesson i is part of the move in hand
  let mvN = 0, moveId = 0, applied = 0;
  const clearMove = () => { mvN = 0; moveId++; };
  const addMove = (i, s, r) => { mvL[mvN] = i; mvS[mvN] = s; mvR[mvN++] = r; inMove[i] = moveId; };

  const undo = () => {
    for (let n = 0; n < applied; n++) lift(mvL[n]);
    for (let n = 0; n < mvN; n++) if (oldS[n] >= 0) put(mvL[n], oldS[n], oldR[n]);
  };
  const rescoreMoved = () => {
    for (let n = 0; n < mvN; n++) {
      let first = true;
      for (let m = 0; m < n; m++) if (cls[mvL[m]] === cls[mvL[n]]) { first = false; break; }
      if (first) scoreClass(cls[mvL[n]]);
    }
  };
  const apply = () => {
    const n = mvN;
    for (let m = 0; m < n; m++) if (!allowed[at(mvL[m], mvS[m], mvR[m])]) return false;
    for (let m = 0; m < n; m++) {
      oldS[m] = slot[mvL[m]];
      oldR[m] = room[mvL[m]];
      lift(mvL[m]);
    }
    for (applied = 0; applied < n; applied++) {
      const i = mvL[applied], s = mvS[applied], r = mvR[applied];
      if (!isFree(i, s, r)) { undo(); return false; }
      put(i, s, r);
    }
    rescoreMoved();
    return true;
  };

  const bestFreeRoom = (i, s, not = -1) => {
    const base = (i * S + s) * R, end = base + coolCount[i * S + s];
    for (let k = base; k < end; k++) {
      const r = coolRooms[k], occupant = roomAt[r * S + s];
      if (r !== not && (occupant < 0 || occupant === i)) return r;
    }
    return -1;
  };

  /** Move i to (s2, r2); lessons in the way go to i's old slot, whoever that displaces comes back, and so on. */
  const chainMove = (i, s2, r2, sidestep = false) => {
    const s1 = slot[i];
    clearMove();
    addMove(i, s2, r2);
    if (s1 === s2) {
      const j = roomAt[r2 * S + s2];
      if (j === i) return false;
      if (j >= 0) addMove(j, s1, room[i]);
      return true;
    }
    if (sidestep) { // whoever holds the room stays at that time and takes another room
      const j = roomAt[r2 * S + s2];
      const r = j < 0 ? -1 : bestFreeRoom(j, s2, r2);
      if (r >= 0 && cls[j] !== cls[i] && tch[j] !== tch[i]) addMove(j, s2, r);
    }
    for (let n = 0; n < mvN; n++) {
      if (n > 10) return false;
      const x = mvL[n], s = mvS[n];
      for (let who = 0; who < 3; who++) {
        const j = who === 0 ? classAt[cls[x] * S + s] : who === 1 ? teacherAt[tch[x] * S + s] : roomAt[mvR[n] * S + s];
        if (j < 0 || inMove[j] === moveId) continue;
        const back = s === s2 ? s1 : s2;
        // The first lesson displaced may take the room that i leaves behind.
        const r = n === 0 && !allowed[at(j, back, room[j])] ? room[i] : room[j];
        if (!allowed[at(j, back, r)]) return false;
        addMove(j, back, r);
      }
    }
    return true;
  };

  /** Exchange the full places of two lessons. */
  const swapMove = (i, j) => {
    if (i === j || (slot[i] === slot[j] && room[i] === room[j])) return false;
    clearMove();
    addMove(i, slot[j], room[j]);
    addMove(j, slot[i], room[i]);
    return true;
  };

  /** Slide a class's day by d slots, keeping rooms where they are free. */
  const shiftMove = (c, d) => {
    clearMove();
    for (const i of lessonsOf[c]) {
      if (slot[i] < 0) continue;
      const s = slot[i] + d;
      if (s < 0 || s >= S) return false;
      const occupant = roomAt[room[i] * S + s];
      const keep = allowed[at(i, s, room[i])] && (occupant < 0 || cls[occupant] === c);
      const r = keep ? room[i] : bestFreeRoom(i, s);
      if (r < 0) return false;
      addMove(i, s, r);
    }
    return mvN > 0;
  };

  // --- Best plan so far ------------------------------------------------------------------------
  const bestSlot = new Int32Array(L), bestRoom = new Int32Array(L);
  let bestRank = Infinity, iterations = 0;
  const keepIfBest = () => {
    const rank = total(RANK);
    if (rank < bestRank - 1e-6) {
      bestRank = rank;
      bestSlot.set(slot);
      bestRoom.set(room);
    }
  };
  const load = (s, r) => {
    for (let i = 0; i < L; i++) lift(i);
    for (let i = 0; i < L; i++) if (s[i] >= 0) put(i, s[i], r[i]);
    scoreAll();
  };
  const loadBest = () => load(bestSlot, bestRoom);

  // --- Simulated annealing -----------------------------------------------------------------------
  const badness = (i) => rankAt[at(i, slot[i], room[i])];
  const anneal = (steps, tempEnd, fall) => {
    const movable = [];
    for (let i = 0; i < L; i++) if (slot[i] >= 0) movable.push(i);
    if (!movable.length) return;
    let energy = total(ANNEAL), rankFloor = bestRank;
    const cool = expSame(-fall / steps);
    let temp = tempEnd / expSame(-fall);
    for (let n = 0; n < steps; n++, temp *= cool) {
      iterations++;
      let i = movable[pick(movable.length)];
      if (random() < 0.5) {
        const other = movable[pick(movable.length)];
        if (badness(other) > badness(i)) i = other;
      }
      const kind = random();
      let ready;
      if (kind < 0.45) {
        const s = slotsOf[i][pick(slotsOf[i].length)];
        let r = random() < 0.6 ? bestFreeRoom(i, s) : pick(R);
        if (r < 0) r = pick(R);
        ready = allowed[at(i, s, r)] && chainMove(i, s, r, random() < 0.5);
      } else if (kind < 0.7) {
        const r = pick(R);
        ready = allowed[at(i, slot[i], r)] && chainMove(i, slot[i], r);
      } else if (kind < 0.92) {
        ready = swapMove(i, movable[pick(movable.length)]);
      } else {
        ready = shiftMove(cls[i], random() < 0.5 ? -1 - pick(3) : 1 + pick(3));
      }
      if (!ready || !apply()) continue;
      const next = total(ANNEAL);
      const delta = next - energy;
      if (delta <= 0 || random() < expSame(-delta / temp)) {
        energy = next;
        if (total(RANK) < rankFloor) { keepIfBest(); rankFloor = bestRank; }
      } else {
        undo();
        rescoreMoved();
      }
    }
  };

  const totalBad = () => { let b = 0; for (let c = 0; c < C; c++) b += cBad[c]; return b; };
  const hotShift = new Float64Array(C);
  /**
   * True when the move in hand surely cannot lower the exact ranking, worked out from the tables alone.
   * It allows for the most that the untested parts could gain: no rule may be broken now, and the
   * shape cost of each class touched could at best fall to zero. Never changes which moves are taken.
   */
  const cannotHelp = () => {
    let change = 0, worstFall = 0;
    for (let m = 0; m < mvN; m++) if (!allowed[at(mvL[m], mvS[m], mvR[m])]) return true;
    for (let m = 0; m < mvN; m++) {
      const i = mvL[m], to = at(i, mvS[m], mvR[m]), from = at(i, slot[i], room[i]);
      change += exactAt[to] - exactAt[from];
      hotShift[cls[i]] += (chanceAt[to] - chanceAt[from]) * hours;
    }
    for (let m = 0; m < mvN; m++) {
      const c = cls[mvL[m]], d = hotShift[c];
      if (Number.isNaN(d)) continue; // class already counted
      change += W.classHotSquared * d * (2 * cHotHours[c] + d) - cShape[c];
      if (-d > worstFall) worstFall = -d;
      hotShift[c] = NaN;
    }
    for (let m = 0; m < mvN; m++) hotShift[cls[mvL[m]]] = 0;
    return change - W.worstClassHot * worstFall > 0.01;
  };

  // --- Exhaustive tidy-up: take any single change that improves the exact ranking ---------------
  // A plan that a whole round could not improve is remembered: trying it again would change nothing.
  const doneSlot = new Int32Array(L).fill(-2), doneRoom = new Int32Array(L).fill(-2);
  let doneTries = 0;
  const alreadyDone = () => {
    for (let i = 0; i < L; i++) if (slot[i] !== doneSlot[i] || room[i] !== doneRoom[i]) return false;
    return true;
  };
  // One round over a big school is already very many tries, and the search brings more rounds.
  const tidyRounds = L > 100 ? 1 : 12;
  const polish = () => {
    if (alreadyDone()) { iterations += doneTries; return; }
    let rank = total(RANK), bad = totalBad();
    const attempt = (ready) => {
      iterations++;
      if (!ready || (bad === 0 && cannotHelp()) || !apply()) return false;
      const next = total(RANK);
      if (next < rank - 1e-6) { rank = next; bad = totalBad(); return true; }
      undo();
      rescoreMoved();
      return false;
    };
    for (let round = 0, improved = true; improved && round < tidyRounds; round++) {
      improved = false;
      const before = iterations;
      for (let c = 0; c < C; c++) { // give a class its whole normal day back
        clearMove();
        for (const i of lessonsOf[c]) if (slot[i] >= 0 && homeSlot[i] >= 0 && homeRoom[i] >= 0) addMove(i, homeSlot[i], homeRoom[i]);
        if (attempt(mvN > 0)) improved = true;
        for (let d = -3; d <= 3; d++) if (d && attempt(shiftMove(c, d))) improved = true;
      }
      for (let i = 0; i < L; i++) {
        if (slot[i] < 0) continue;
        if (homeSlot[i] >= 0 && homeRoom[i] >= 0 && (slot[i] !== homeSlot[i] || room[i] !== homeRoom[i]) &&
            attempt(chainMove(i, homeSlot[i], homeRoom[i]))) improved = true;
        for (const p of options[i]) {
          const r = p % R, s = (p - r) / R;
          if (s === slot[i] && r === room[i]) continue;
          if (attempt(chainMove(i, s, r))) { improved = true; continue; }
          // The sidestep is the same move again unless someone else holds the room at that time.
          if (s === slot[i] || roomAt[r * S + s] < 0) iterations++;
          else if (attempt(chainMove(i, s, r, true))) improved = true;
        }
        for (let j = i + 1; j < L; j++) if (slot[j] >= 0 && attempt(swapMove(i, j))) improved = true;
      }
      if (!improved) {
        doneSlot.set(slot);
        doneRoom.set(room);
        doneTries = iterations - before;
      }
    }
    keepIfBest();
  };

  // --- Finding a place for a lesson that has none -------------------------------------------------
  const insert = (first, maxBad) => {
    const locked = new Uint8Array(L);
    let budget = 6000;
    const badNow = () => { scoreAll(); return totalBad(); };
    const place = (queue, depth) => {
      if (!queue.length) return badNow() <= maxBad;
      const [i, ...rest] = queue;
      locked[i] = 1;
      for (const p of options[i]) {
        const r = p % R, s = (p - r) / R;
        if (--budget < 0) break;
        const inWay = [...new Set([classAt[cls[i] * S + s], teacherAt[tch[i] * S + s], roomAt[r * S + s]])].filter((j) => j >= 0);
        if (inWay.length && (depth === 0 || inWay.some((j) => locked[j]))) continue;
        const from = inWay.map((j) => [j, slot[j], room[j]]);
        inWay.forEach(lift);
        put(i, s, r);
        if (place([...inWay, ...rest], inWay.length ? depth - 1 : depth)) return true;
        lift(i);
        for (const [j, sj, rj] of from) put(j, sj, rj);
      }
      locked[i] = 0;
      return false;
    };
    for (let depth = 0; depth <= 3; depth++) {
      budget = 6000;
      if (place([first], depth)) return true;
    }
    return false;
  };
  const rescueLost = () => {
    let rescued = false;
    const waiting = lessons.map((_, i) => i).filter((i) => slot[i] < 0 && options[i].length)
      .sort((a, b) => options[a].length - options[b].length || a - b);
    for (const i of waiting) {
      scoreAll();
      const bad = cBad.reduce((a, b) => a + b, 0);
      if (insert(i, bad)) { scoreAll(); keepIfBest(); rescued = true; continue; }
      // No tidy place: accept a broken run or gap for a moment and let the search repair it.
      const s0 = slot.slice(), r0 = room.slice();
      if (insert(i, Infinity)) {
        scoreAll();
        anneal(8000, 5, 3.7);
        if (bestSlot[i] >= 0) { loadBest(); rescued = true; } else load(s0, r0);
      } else scoreAll();
    }
    return rescued;
  };

  // --- Run ------------------------------------------------------------------------------------------
  for (let i = 0; i < L; i++) {
    const s = homeSlot[i], r = homeRoom[i];
    if (s >= 0 && r >= 0 && allowed[at(i, s, r)] && isFree(i, s, r)) put(i, s, r);
  }
  scoreAll();
  keepIfBest();
  const costStart = bestRank;
  rescueLost();
  loadBest();

  const budget = opts.iterations ?? Math.min(300000, 3500 * L);
  // No move can pay for itself if all the heat risk together is worth less than one change of room.
  const worthSearching = () => {
    let risk = 0, bad = 0, smallest = Infinity;
    for (let i = 0; i < L; i++) {
      if (slot[i] >= 0) risk += riskAt[at(i, slot[i], room[i])];
      smallest = Math.min(smallest, classes[cls[i]].size);
    }
    for (let c = 0; c < C; c++) bad += cBad[c];
    return bad > 0 || risk > W.roomChangeC * smallest * hours;
  };
  const rounds = 5;
  if (worthSearching() && budget > 0) {
    for (let n = 0; n < rounds; n++) {
      loadBest();
      anneal(Math.ceil(budget / rounds), 1.5, n === 0 ? 5.6 : 5.1);
      loadBest();
      polish();
    }
    loadBest();
    if (rescueLost()) {
      loadBest();
      anneal(Math.ceil(budget / rounds), 1.5, 4.6);
    }
  }
  loadBest();
  polish();

  // --- Result -----------------------------------------------------------------------------------------
  const assignments = lessons.map((l, i) => {
    if (bestSlot[i] >= 0) return { lessonId: l.id, start: grid[bestSlot[i]], roomId: rooms[bestRoom[i]].id, held: true };
    // Only a lesson that cannot get power is given up. If the timetable we were given is already
    // broken and another lesson has no legal place, it stays put so that checkPlan() reports it.
    return { lessonId: l.id, start: l.start, roomId: l.roomId, held: !l.needsPower };
  });
  return {
    id: "shadebell", label: "ShadeBell plan", assignments,
    stats: { iterations, costStart, costEnd: bestRank, seed },
  };
}
