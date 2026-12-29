#!/usr/bin/env node
// Deterministic made-up schools for the evaluation. The same seed always gives the same school.
//   node scripts/generate-school.mjs 42 > school.json
import { pathToFileURL } from "node:url";

const SETTINGS = { periodMin: 45, earliestStart: 405, latestEnd: 990, maxRun: 3, maxGap: 2, hotLimitC: 39.4, severeLimitC: 46 };
const SUBJECTS = ["Bangla", "English", "Maths", "Science", "Social Studies", "Religious Studies", "Agriculture", "Arts and Crafts"];
const HOME_ROOM_TYPES = [
  // type, weight, shade range
  ["metal-roof", 4, 0.05, 0.35],
  ["concrete-top-floor", 3, 0.1, 0.35],
  ["concrete-ground-floor", 3, 0.4, 0.75],
  ["thatch-or-insulated", 1, 0.3, 0.6],
];

function randomFrom(seed) {
  let a = seed >>> 0; // mulberry32
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const chance = (p) => next() < p;
  const shuffle = (xs) => {
    const out = xs.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return { next, int, chance, shuffle, pick: (xs) => xs[int(0, xs.length - 1)] };
}

/**
 * A valid school with a clash-free normal timetable: 4 to 12 classes, varied rooms, sizes and start times.
 * In every period each teacher has at most one class. Only the ICT teacher uses the lab and only the
 * PE teacher uses the outdoor space, so rooms cannot clash either.
 */
export function generateSchool(seed = 1) {
  if (!Number.isSafeInteger(seed)) throw new TypeError("seed must be a whole number");
  const r = randomFrom(seed);
  const nClasses = r.int(4, 12);
  const hasPower = r.chance(0.85);
  const hasFans = hasPower && r.chance(0.8);
  const hasLab = hasPower && r.chance(0.7);
  const hasOutdoor = r.chance(0.8);
  const hasHall = r.chance(0.5);

  const classes = Array.from({ length: nClasses }, (_, i) => ({
    id: `c${i + 1}`,
    name: `Class ${i + 1}`,
    size: r.int(20, 54),
    ageNote: "",
  }));
  const biggest = Math.max(...classes.map((c) => c.size));
  const roundUp = (n) => Math.ceil(n / 5) * 5;

  const weights = HOME_ROOM_TYPES.flatMap((t) => Array(t[1]).fill(t));
  const nSpare = r.int(0, 2);
  const rooms = Array.from({ length: nClasses + nSpare }, (_, i) => {
    const [type, , shadeLo, shadeHi] = r.pick(weights);
    return {
      id: `r${i + 1}`,
      name: `Room ${i + 1}`,
      type,
      vent: r.pick(["low", "medium", "medium", "high"]),
      shade: Number((shadeLo + r.next() * (shadeHi - shadeLo)).toFixed(2)),
      capacity: i < nClasses ? roundUp(classes[i].size + r.int(0, 8)) : r.int(6, 11) * 5,
      fans: hasFans && r.chance(0.9),
      power: hasPower,
      kind: "classroom",
      calibrationC: 0,
    };
  });
  const addRoom = (id, name, type, kind, vent, shade, power) =>
    rooms.push({ id, name, type, vent, shade, capacity: roundUp(biggest + 5), fans: power && hasFans, power, kind, calibrationC: 0 });
  if (hasHall) addRoom("hall", "Hall", r.pick(["concrete-ground-floor", "metal-roof"]), "hall", "high", 0.4, hasPower);
  if (hasLab) addRoom("lab", "ICT Lab", r.pick(["concrete-ground-floor", "concrete-top-floor"]), "lab", "medium", 0.4, true);
  if (hasOutdoor) addRoom("yard", "Tree Yard", "outdoor-shade", "outdoor", "high", r.pick([0.6, 0.7, 0.8]), false);

  const teacherSubjects = [
    ...(hasLab ? ["ICT"] : []),
    ...(hasOutdoor ? ["Physical Education"] : []),
    ...r.shuffle(SUBJECTS),
    ...r.shuffle(SUBJECTS),
  ].slice(0, nClasses + r.int(1, 3));
  const teachers = teacherSubjects.map((_, i) => ({ id: `t${i + 1}`, name: `Teacher ${String.fromCharCode(65 + i)}` }));

  // Three lessons, a one-period break, then two or three more.
  const firstStart = r.pick([495, 540, 540]); // 08:15 or 09:00
  const periods = r.pick([[0, 1, 2, 4, 5], [0, 1, 2, 4, 5, 6], [0, 1, 2, 4, 5, 6]]);
  const seen = classes.map(() => new Set());
  const lessons = [];
  periods.forEach((period, p) => {
    // Of several random allocations, keep the one that repeats a subject for the fewest classes.
    let best = null;
    let bestRepeats = Infinity;
    for (let attempt = 0; attempt < 30 && bestRepeats > 0; attempt++) {
      const order = r.shuffle(teachers.map((_, i) => i));
      const repeats = classes.filter((_, c) => seen[c].has(teacherSubjects[order[c]])).length;
      if (repeats < bestRepeats) [best, bestRepeats] = [order, repeats];
    }
    classes.forEach((cls, c) => {
      const subject = teacherSubjects[best[c]];
      const repeated = seen[c].has(subject);
      seen[c].add(subject);
      // A second ICT or PE lesson in one day is classroom theory: one power cut must not cost a class two lessons.
      const lab = subject === "ICT" && !repeated;
      const outdoor = subject === "Physical Education" && !repeated;
      lessons.push({
        id: `${cls.id}-${p + 1}`,
        classId: cls.id,
        teacherId: teachers[best[c]].id,
        subject: repeated && (subject === "ICT" || subject === "Physical Education") ? `${subject} (theory)` : subject,
        start: firstStart + period * SETTINGS.periodMin,
        roomId: lab ? "lab" : outdoor ? "yard" : rooms[c].id,
        needsPower: lab,
        active: outdoor,
        fixed: !lab && r.chance(0.04),
        needsKind: lab ? "lab" : outdoor ? "outdoor" : null,
      });
    });
  });

  return {
    schemaVersion: 1,
    name: `Generated School ${seed}`,
    synthetic: true,
    note: `Made-up school from scripts/generate-school.mjs, seed ${seed}.`,
    settings: { ...SETTINGS },
    rooms,
    classes,
    teachers,
    lessons,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(generateSchool(Number(process.argv[2] ?? 1)), null, 2));
}
