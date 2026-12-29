// Fixtures for the engine tests: hand-made weather and a generator of random but workable schools.
import { checkPlan, normalPlan, slotGrid } from "../app/engine/planner.js";
import { ROOM_TYPES } from "../app/engine/roomModel.js";

export function rng(seed) {
  let x = (seed * 2654435761 + 12345) >>> 0;
  return () => {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}

/** Coolest at 06:00, warmest at 14:00. */
export function makeWeather({ low = 28, high = 37, dew = 26, sunFactor = 1 } = {}) {
  const hourly = Array.from({ length: 24 }, (_, h) => {
    const f = h >= 6 && h <= 14
      ? (1 - Math.cos((Math.PI * (h - 6)) / 8)) / 2
      : (1 + Math.cos((Math.PI * ((h - 14 + 24) % 24)) / 16)) / 2;
    return { h, tempC: low + (high - low) * f, dewC: Math.min(dew, low + (high - low) * f) };
  });
  return {
    id: "t", label: "Test", date: "2024-04-25", observed: false, source: "test fixture",
    latDeg: 23.8, sunrise: 330, sunset: 1105, sunFactor, hourly,
  };
}
export const HOT = makeWeather();
export const MILD = makeWeather({ low: 17, high: 26, dew: 14 });
export const NO_CUT = { outage: false, start: 0, end: 0 };
export const CUT = { outage: true, start: 720, end: 960 };

export const SETTINGS = {
  periodMin: 45, earliestStart: 405, latestEnd: 990, maxRun: 3, maxGap: 2, hotLimitC: 39.4, severeLimitC: 46,
};

export const makeRoom = (o = {}) => ({
  id: "r0", name: "Room", type: "metal-roof", vent: "medium", shade: 0, capacity: 45,
  fans: true, power: true, kind: "classroom", calibrationC: 0, ...o,
});
export const makeLesson = (o = {}) => ({
  id: "l0", classId: "c0", teacherId: "t0", subject: "Maths", start: 495, roomId: "r0",
  needsPower: false, active: false, fixed: false, needsKind: null, ...o,
});
export function makeSchool({ rooms, classes, lessons, settings }) {
  return {
    schemaVersion: 1, name: "Test school", synthetic: true, note: "", settings: { ...SETTINGS, ...settings },
    rooms, classes,
    teachers: [...new Set(lessons.map((l) => l.teacherId))].map((id) => ({ id, name: `Teacher ${id}` })),
    lessons,
  };
}

/** A random school whose normal timetable has no violations when the power is on. */
export function randomSchool(seed, o = {}) {
  const rnd = rng(seed);
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const from = (list) => list[Math.floor(rnd() * list.length)];
  const nClass = o.classes ?? int(2, 9), nRoom = o.rooms ?? nClass + int(0, 3);
  const perClass = o.lessons ?? int(3, 6);
  const settings = { ...SETTINGS, ...o.settings };
  const indoor = Object.keys(ROOM_TYPES).filter((t) => t !== "outdoor-shade");
  const rooms = Array.from({ length: nRoom }, (_, r) => {
    const outdoor = r === nRoom - 1 && nRoom > nClass;
    const lab = r === 0;
    return makeRoom({
      id: `r${r}`, name: `Room ${r}`, type: outdoor ? "outdoor-shade" : from(indoor),
      vent: from(["low", "medium", "high"]), shade: outdoor ? 0.7 : Math.round(rnd() * 8) / 10,
      capacity: outdoor ? 80 : from([40, 45, 50, 60]), fans: !outdoor && rnd() < 0.6,
      power: !outdoor && (lab || rnd() < 0.7), kind: outdoor ? "outdoor" : lab ? "lab" : "classroom",
    });
  });
  const classes = Array.from({ length: nClass }, (_, c) => ({ id: `c${c}`, name: `Class ${c + 1}`, size: int(22, 56), ageNote: "" }));
  const nTeacher = nClass + int(0, 2);
  const grid = slotGrid({ settings });
  const from8 = Math.min(o.firstSlot ?? 2, grid.length - perClass);
  for (let attempt = 0; attempt < 400; attempt++) {
    const lessons = [];
    const busy = new Set();
    let ok = true;
    for (const c of classes) {
      let s = from8 + int(0, 1), run = 0;
      for (let n = 0; n < perClass && ok; n++) {
        if (run === settings.maxRun || (run && rnd() < 0.15)) { s += int(1, settings.maxGap); run = 0; }
        let done = false;
        for (let k = 0; k < 40 && !done && s < grid.length; k++) {
          const room = from(rooms), t = `t${int(0, nTeacher - 1)}`;
          if (room.capacity < c.size || busy.has(`${room.id}@${s}`) || busy.has(`${t}@${s}`)) continue;
          busy.add(`${room.id}@${s}`).add(`${t}@${s}`);
          lessons.push(makeLesson({
            id: `l${lessons.length}`, classId: c.id, teacherId: t, start: grid[s], roomId: room.id,
            subject: from(["Maths", "Science", "English", "Bangla", "Art"]),
            needsPower: room.power && rnd() < 0.15, fixed: rnd() < 0.06,
            needsKind: room.kind !== "classroom" && rnd() < 0.5 ? room.kind : null,
            active: room.kind === "outdoor" && rnd() < 0.5,
          }));
          done = true;
        }
        ok = done;
        s++;
        run++;
      }
      if (!ok) break;
    }
    if (!ok) continue;
    const school = makeSchool({ rooms, classes, lessons, settings });
    if (checkPlan(school, normalPlan(school), NO_CUT).ok) return school;
  }
  return randomSchool(seed + 100000, o);
}
