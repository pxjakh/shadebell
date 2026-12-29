// Turns a plan into short sentences for a head teacher.
// Reasons are worked out from the heat model and by asking checkPlan() what would break if the
// lesson stayed where it was; nothing here is a guess about what the search was "thinking".

import { dayModel, inOutage, mergeParams, ROOM_TYPES } from "./roomModel.js";
import { hasPowerFor } from "./metrics.js";
import { checkPlan, slotGrid } from "./planner.js";

const clock = (m) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
const deg = (c) => `${Math.round(c)} °C`;
const deg1 = (c) => `${c.toFixed(1)} °C`;
const listWords = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

export function explainMoves(school, plan, weather, power, opts = {}) {
  const { periodMin, hotLimitC, severeLimitC, maxRun, maxGap } = school.settings;
  const model = dayModel(weather, power, opts.params);
  const rooms = new Map(school.rooms.map((r) => [r.id, r]));
  const classes = new Map(school.classes.map((c) => [c.id, c]));
  const teachers = new Map(school.teachers.map((t) => [t.id, t]));
  const placed = new Map(plan.assignments.map((a) => [a.lessonId, a]));
  const titleOf = (l) => `${classes.get(l.classId).name} ${l.subject}`;
  const outageText = () => `the power cut (${clock(power.start)}–${clock(power.end)})`;

  const lookAt = (lesson, start, roomId) => {
    const room = rooms.get(roomId);
    if (!room) return { room: null, feelsC: null, parts: null };
    return { room, ...model(room, classes.get(lesson.classId).size, start, periodMin, lesson.active) };
  };
  const canRun = (lesson, p) => !!p.room && hasPowerFor(lesson, p.room, p.start, periodMin, power);

  /** Why the new place is cooler, from the largest differences in the heat breakdown. */
  const whyCooler = (old, now) => {
    const causes = [];
    const cause = (gain, text) => { if (gain >= 0.5) causes.push({ gain, text }); };
    const time = clock(now.start);
    cause(old.parts.outdoorC - now.parts.outdoorC,
      `the air outside feels cooler at ${time} than at ${clock(old.start)}`);
    const type = ROOM_TYPES[old.room.type].label.toLowerCase();
    const sameRoom = old.room === now.room;
    cause(old.parts.buildingC - now.parts.buildingC,
      old.parts.buildingC >= 0.5
        ? sameRoom
          ? `${old.room.name} (${type}) has taken in less heat from the sun by ${time}`
          : `the sun on ${old.room.name} (${type}) adds ${deg1(old.parts.buildingC)} at ${clock(old.start)}`
        : `${now.room.name} stays cooler than the outdoor air at ${time}`);
    cause(old.parts.peopleC - now.parts.peopleC,
      now.room.kind === "outdoor"
        ? "body heat blows away outdoors"
        : sameRoom
          ? "the class's body heat matters less in cooler air"
          : `the class's body heat builds up less in ${now.room.name}, which has more space or air`);
    cause(old.parts.fanC - now.parts.fanC,
      now.fanOn && !old.fanOn
        ? inOutage(old.start, periodMin, power) && old.room.fans && old.room.power
          ? `${outageText()} would stop the fan at ${clock(old.start)}`
          : `${now.room.name} has a working fan`
        : "a fan helps more in cooler air");
    cause(old.parts.calibrationC - now.parts.calibrationC,
      `your thermometer reading shows ${old.room.name} runs hotter than the model expects`);
    causes.sort((a, b) => b.gain - a.gain);
    return causes.slice(0, 2).map((c) => c.text);
  };

  /** What would break if this one lesson went back to its normal place. */
  const whyNotStay = (lesson, now) => {
    const trial = {
      ...plan,
      assignments: plan.assignments.map((a) =>
        a.lessonId === lesson.id ? { ...a, start: lesson.start, roomId: lesson.roomId } : a),
    };
    const already = new Set(checkPlan(school, plan, power).violations.map((v) => v.code + v.message));
    const broken = checkPlan(school, trial, power).violations.filter((v) => !already.has(v.code + v.message));
    const codes = new Set(broken.map((v) => v.code));
    const inOldSlot = school.lessons.filter((o) => {
      const a = placed.get(o.id);
      return o.id !== lesson.id && a?.held && Math.abs(a.start - lesson.start) < periodMin;
    });
    const when = clock(lesson.start);
    const out = [];
    const roomTaker = inOldSlot.find((o) => placed.get(o.id).roomId === lesson.roomId);
    if (codes.has("room-clash") && roomTaker) {
      out.push(`${titleOf(roomTaker)} now uses ${rooms.get(lesson.roomId).name} at ${when}`);
    }
    const teacherTaker = inOldSlot.find((o) => o.teacherId === lesson.teacherId);
    if (codes.has("teacher-clash") && teacherTaker) {
      out.push(`${teachers.get(lesson.teacherId)?.name ?? "the teacher"} now teaches ${titleOf(teacherTaker)} at ${when}`);
    }
    const classTaker = inOldSlot.find((o) => o.classId === lesson.classId);
    if (codes.has("class-clash") && classTaker) out.push(`the class now has ${classTaker.subject} at ${when}`);
    if (!out.length && codes.has("run-too-long")) {
      out.push(`staying at ${when} would give a class more than ${maxRun} lessons in a row`);
    }
    if (!out.length && codes.has("gap-too-long")) {
      out.push(`staying at ${when} would leave a class waiting more than ${maxGap} free slots`);
    }
    return out;
  };

  /** Why the planner could not hold a lesson: the first thing in the way, from the school's own data. */
  const whyNotHeld = (lesson) => {
    const size = classes.get(lesson.classId).size;
    const kind = { lab: "lab", hall: "hall", outdoor: "outdoor place" }[lesson.needsKind] ?? "room";
    const ofKind = school.rooms.filter((r) => !lesson.needsKind || r.kind === lesson.needsKind);
    if (!ofKind.length) return `It needs ${kind === "outdoor place" ? "an" : "a"} ${kind}, and the school has none.`;
    const largest = Math.max(...ofKind.map((r) => r.capacity));
    if (size > largest) {
      return `The class has ${size} children, and the largest ${kind} has ${largest} places. Split the class or find a bigger ${kind}.`;
    }
    const usable = ofKind.filter((r) => r.capacity >= size && (!lesson.needsPower || r.power));
    if (!usable.length) return `It needs electricity, and no ${kind} big enough for the class has it. Plan a way to make up the lesson.`;
    const works = (start) => usable.some((r) => hasPowerFor(lesson, r, start, periodMin, power));
    const grid = slotGrid(school);
    if (lesson.fixed && !works(lesson.start)) {
      return `It needs electricity, its time is fixed, and that time falls in ${outageText()}. ${
        grid.some(works) ? "Free it to move, or plan" : "Plan"} a way to make it up.`;
    }
    if (!grid.some(works)) return `It needs electricity, and ${outageText()} leaves no lesson time with power. Plan a way to make up the lesson.`;
    const suitable = lesson.needsPower ? "It needs electricity, and no suitable powered" : "No suitable";
    const cut = lesson.needsPower && power?.outage ? ` outside ${outageText()}` : "";
    return lesson.fixed
      ? `${suitable} ${kind} could be freed at its fixed time. Free it to move, or plan a way to make it up.`
      : `${suitable} ${kind} could be found${cut} at a time that keeps to the timetable rules. Plan a way to make up the lesson.`;
  };

  const entries = school.lessons.map((lesson) => {
    const a = placed.get(lesson.id);
    const home = { start: lesson.start, ...lookAt(lesson, lesson.start, lesson.roomId), roomId: lesson.roomId };
    const before = { start: lesson.start, roomId: lesson.roomId, feelsC: home.feelsC };
    const name = titleOf(lesson);
    const homeWorks = canRun(lesson, home);

    const now = a && { start: a.start, ...lookAt(lesson, a.start, a.roomId), roomId: a.roomId };
    const held = !!a && a.held !== false && canRun(lesson, now);
    if (!held) {
      const after = a ? { start: a.start, roomId: a.roomId, feelsC: now.feelsC } : null;
      const needsPowerNow = lesson.needsPower && !(now && canRun(lesson, now));
      let reason;
      if (!a) reason = "The plan does not mention this lesson.";
      else if (!now.room) reason = "The plan puts it in a room that is not on the school's list.";
      else if (plan.id === "shadebell") reason = whyNotHeld(lesson);
      else if (needsPowerNow) {
        reason = now.room.power && power?.outage
          ? `It needs electricity and falls in ${outageText()}.`
          : "It needs electricity and its room has none.";
      } else if (plan.id === "short") reason = "It does not fit in the shortened school day.";
      else reason = "The plan marks this lesson as not held.";
      return {
        lessonId: lesson.id, moved: false, held: false, before, after, rank: 0,
        headline: `${name} at ${clock(lesson.start)} is not held.`, reason,
      };
    }

    const after = { start: a.start, roomId: a.roomId, feelsC: now.feelsC };
    const hot = now.feelsC >= hotLimitC;
    const moved = a.start !== lesson.start || a.roomId !== lesson.roomId;
    const change = now.feelsC - home.feelsC; // above zero = hotter
    const hotNote = hot
      ? `It is still above the ${deg1(hotLimitC)} limit, so ${lesson.active ? "swap exercise for a quiet activity" : "plan water, rest and lighter work"}.${
        now.feelsC >= severeLimitC ? " This is severe heat: follow official advice on whether to hold it at all." : ""}`
      : "";

    if (!moved) {
      let why = "The normal place stays below the heat limit.";
      if (hot) {
        why = plan.id !== "shadebell"
          ? "This plan does not move it."
          : lesson.fixed
            ? "Its time is fixed, and no change of room was found that helps overall."
            : "No cooler place was found that keeps to the rules without costing other classes more.";
      }
      return {
        lessonId: lesson.id, moved, held, before, after, rank: hot ? 2 : 3,
        headline: `${name} stays in ${now.room.name} at ${clock(a.start)} (feels like ${deg(now.feelsC)}).`,
        reason: [why, hotNote].filter(Boolean).join(" "),
      };
    }

    const from = home.room?.name ?? lesson.roomId;
    const headline = a.start === lesson.start
      ? `${name} at ${clock(a.start)} moves from ${from} (feels like ${deg(home.feelsC)}) to ${now.room.name} (${deg(now.feelsC)}).`
      : a.roomId === lesson.roomId
        ? `${name} stays in ${from} but moves from ${clock(lesson.start)} (feels like ${deg(home.feelsC)}) to ${clock(a.start)} (${deg(now.feelsC)}).`
        : `${name} moves from ${from} at ${clock(lesson.start)} (feels like ${deg(home.feelsC)}) to ${now.room.name} at ${clock(a.start)} (${deg(now.feelsC)}).`;

    const sentences = [];
    if (!homeWorks) {
      sentences.push(home.room?.power
        ? `It needs electricity, and its normal time falls in ${outageText()}.`
        : "It needs electricity and its normal room has none.");
    }
    if (plan.dayShiftMin) {
      const by = Math.abs(plan.dayShiftMin);
      sentences.push(`The whole school day moves ${by} minutes ${plan.dayShiftMin < 0 ? "earlier" : "later"}.`);
    }
    // "Useful" means cooler in a way that matters: the lesson was over the limit, or too near it to be sure.
    const under = hotLimitC - home.feelsC;
    const near = under > 0 && under <= 2 * mergeParams(opts.params).modelErrorC;
    const useful = change <= -0.5 && (under <= 0 || near);
    if (useful && near && homeWorks && !plan.dayShiftMin) {
      sentences.push(`Its normal place is only ${deg1(under)} under the limit, too close to rely on.`);
    }
    if (change <= -0.5) {
      const causes = whyCooler(home, now);
      if (causes.length) sentences.push(`It feels cooler because ${causes.join(", and ")}.`);
      else sentences.push(`It feels ${deg1(-change)} cooler there.`);
    }
    if (!useful && homeWorks && !plan.dayShiftMin) {
      const blocks = whyNotStay(lesson, now);
      if (blocks.length) sentences.push(`It gives up its normal place because ${listWords(blocks)}.`);
    }
    if (change >= 0.5) {
      sentences.push(!homeWorks || plan.dayShiftMin
        ? `This lesson gets ${deg1(change)} hotter than in its normal place.`
        : `This lesson gets ${deg1(change)} hotter so that the school as a whole is cooler.`);
    } else if (change > -0.5) {
      sentences.push(home.feelsC >= hotLimitC && !hot
        ? "It feels only slightly cooler, but that is just enough to come under the limit."
        : change <= -0.1 ? `It feels only ${deg1(-change)} cooler.` : "It feels about the same as before.");
    }
    if (hotNote) sentences.push(hotNote);
    return { lessonId: lesson.id, moved, held, before, after, rank: 1, headline, reason: sentences.join(" ") };
  });

  // Lost lessons first, then moves (biggest relief first), then lessons still hot, then the rest.
  const relief = (e) => (e.moved && e.after ? e.before.feelsC - e.after.feelsC : 0);
  return entries
    .map((e, i) => ({ e, i }))
    .sort((x, y) => x.e.rank - y.e.rank || relief(y.e) - relief(x.e) || x.i - y.i)
    .map(({ e: { rank, ...entry } }) => entry);
}
