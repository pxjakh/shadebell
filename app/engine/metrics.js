// Scores any plan, ShadeBell's or a baseline, by the same rules.

import { dayModel, inOutage } from "./roomModel.js";

/** Can this lesson run here? A lesson that needs power cannot, in a cut or an unpowered room. */
export function hasPowerFor(lesson, room, start, dur, power) {
  return !lesson.needsPower || (!!room?.power && !inOutage(start, dur, power));
}

export function evaluatePlan(school, plan, weather, power, opts = {}) {
  const { periodMin, hotLimitC, severeLimitC } = school.settings;
  const hours = periodMin / 60;
  const model = dayModel(weather, power, opts.params);
  const rooms = new Map(school.rooms.map((r) => [r.id, r]));
  const classes = new Map(school.classes.map((c) => [c.id, c]));
  const placed = new Map(plan.assignments.map((a) => [a.lessonId, a]));

  const byClass = {};
  for (const c of school.classes) byClass[c.id] = { hotHours: 0, heldHours: 0 };
  let hotStudentHours = 0, severeStudentHours = 0, degreeHours = 0;
  let heldCount = 0, movedLessons = 0, peakFeelsC = null;

  const cells = school.lessons.map((lesson) => {
    const a = placed.get(lesson.id);
    const start = a ? a.start : lesson.start;
    const roomId = a ? a.roomId : lesson.roomId;
    const room = rooms.get(roomId);
    const cls = classes.get(lesson.classId);
    const held = !!a && a.held !== false && !!room && hasPowerFor(lesson, room, start, periodMin, power);
    const feelsC = room ? model(room, cls.size, start, periodMin, lesson.active).feelsC : null;
    const hot = held && feelsC >= hotLimitC;
    if (held) {
      heldCount++;
      byClass[cls.id].heldHours += hours;
      if (start !== lesson.start || roomId !== lesson.roomId) movedLessons++;
      if (peakFeelsC === null || feelsC > peakFeelsC) peakFeelsC = feelsC;
      if (hot) {
        hotStudentHours += cls.size * hours;
        degreeHours += cls.size * hours * (feelsC - hotLimitC);
        byClass[cls.id].hotHours += hours;
      }
      if (feelsC >= severeLimitC) severeStudentHours += cls.size * hours;
    }
    // A lesson that is not held still reports what its place would have felt like.
    return { lessonId: lesson.id, classId: lesson.classId, roomId, start, held, feelsC, hot };
  });

  let worstClass = { classId: school.classes[0]?.id ?? null, hotHours: 0 };
  for (const c of school.classes) {
    if (byClass[c.id].hotHours > worstClass.hotHours) {
      worstClass = { classId: c.id, hotHours: byClass[c.id].hotHours };
    }
  }
  const total = school.lessons.length;
  return {
    hotStudentHours, severeStudentHours, degreeHours,
    lessonHoursScheduled: total * hours,
    lessonHoursHeld: heldCount * hours,
    lessonHoursLost: (total - heldCount) * hours,
    keptPct: total ? (100 * heldCount) / total : 100,
    worstClass, byClass, peakFeelsC, movedLessons, cells,
  };
}
