// Two made-up sample schools. Nobody and no place here is real: they exist to show how the planner works.
// The timetables are written as a grid, one row per class, so they can be checked by eye.

const SETTINGS = {
  periodMin: 45,
  earliestStart: 405, // 06:45
  latestEnd: 990, // 16:30
  maxRun: 3,
  maxGap: 2,
  hotLimitC: 39.4,
  severeLimitC: 46,
};

// 09:00, 09:45, 10:30, break, 12:00, 12:45, 13:30. The last lesson ends at 14:15.
const NORMAL_STARTS = [540, 585, 630, 720, 765, 810];

const SUBJECTS = {
  ban: { subject: "Bangla" },
  eng: { subject: "English" },
  mat: { subject: "Maths" },
  sci: { subject: "Science" },
  bgs: { subject: "Social Studies" },
  rel: { subject: "Religious Studies" },
  agr: { subject: "Agriculture" },
  art: { subject: "Arts and Crafts" },
  ict: { subject: "ICT", needsPower: true, needsKind: "lab" },
  pe: { subject: "Physical Education", active: true, needsKind: "outdoor" },
};

/** Grid cells are subject-teacher, with * for a lesson that must stay at its normal time. */
function buildSchool({ name, note, rooms, classes, teachers, grid }) {
  const special = { lab: rooms.find((r) => r.kind === "lab")?.id, outdoor: rooms.find((r) => r.kind === "outdoor")?.id };
  const lessons = classes.flatMap(({ id: classId, homeRoom }) =>
    grid[classId].split(/\s+/).map((cell, i) => {
      const [, key, letter, star] = /^([a-z]+)-([A-Z])(\*?)$/.exec(cell);
      const { subject, needsPower = false, active = false, needsKind = null } = SUBJECTS[key];
      return {
        id: `${classId}-${i + 1}`,
        classId,
        teacherId: `t-${letter.toLowerCase()}`,
        subject,
        start: NORMAL_STARTS[i],
        roomId: needsKind ? special[needsKind] : homeRoom,
        needsPower,
        active,
        fixed: star === "*",
        needsKind,
      };
    }),
  );
  return {
    schemaVersion: 1,
    name,
    synthetic: true,
    note,
    settings: { ...SETTINGS },
    rooms: rooms.map((r) => ({ ...r, calibrationC: 0 })),
    classes: classes.map(({ homeRoom, ...c }) => c),
    teachers: teachers.map((letter) => ({ id: `t-${letter.toLowerCase()}`, name: `Teacher ${letter}` })),
    lessons,
  };
}

const metal = { type: "metal-roof", kind: "classroom", fans: true, power: true };
const topFloor = { type: "concrete-top-floor", kind: "classroom", fans: true, power: true };
const groundFloor = { type: "concrete-ground-floor", kind: "classroom", fans: true, power: true };

const cityHighSchool = buildSchool({
  name: "Sample City High School",
  note: "Made-up example. Rooms, class sizes, teachers and timetable are invented to resemble a Dhaka school.",
  rooms: [
    { id: "shed-1", name: "Tin Shed 1", ...metal, vent: "medium", shade: 0.1, capacity: 50 },
    { id: "shed-2", name: "Tin Shed 2", ...metal, vent: "medium", shade: 0.1, capacity: 50 },
    { id: "shed-3", name: "Tin Shed 3", ...metal, vent: "low", shade: 0.25, capacity: 46 },
    { id: "top-1", name: "Room 301", ...topFloor, vent: "medium", shade: 0.15, capacity: 48 },
    { id: "top-2", name: "Room 302", ...topFloor, vent: "medium", shade: 0.15, capacity: 44 },
    { id: "top-3", name: "Room 303", ...topFloor, vent: "high", shade: 0.25, capacity: 44 },
    { id: "ground-1", name: "Room 101", ...groundFloor, vent: "medium", shade: 0.6, capacity: 50 },
    { id: "ground-2", name: "Room 102", ...groundFloor, vent: "high", shade: 0.5, capacity: 44 },
    { id: "library", name: "Library Hall", ...groundFloor, kind: "hall", vent: "high", shade: 0.6, capacity: 60 },
    { id: "ict-lab", name: "ICT Lab", ...topFloor, kind: "lab", vent: "medium", shade: 0.3, capacity: 48 },
    { id: "courtyard", name: "Tree Courtyard", type: "outdoor-shade", kind: "outdoor", vent: "high", shade: 0.8, capacity: 60, fans: false, power: false },
  ],
  classes: [
    { id: "6a", name: "Class 6A", size: 48, ageNote: "about 11 to 12 years", homeRoom: "shed-1" },
    { id: "6b", name: "Class 6B", size: 46, ageNote: "about 11 to 12 years", homeRoom: "shed-2" },
    { id: "7a", name: "Class 7A", size: 44, ageNote: "about 12 to 13 years", homeRoom: "shed-3" },
    { id: "7b", name: "Class 7B", size: 43, ageNote: "about 12 to 13 years", homeRoom: "top-1" },
    { id: "8a", name: "Class 8A", size: 41, ageNote: "about 13 to 14 years", homeRoom: "top-2" },
    { id: "8b", name: "Class 8B", size: 38, ageNote: "about 13 to 14 years", homeRoom: "top-3" },
    { id: "9", name: "Class 9", size: 36, ageNote: "about 14 to 15 years", homeRoom: "ground-1" },
    { id: "10", name: "Class 10", size: 32, ageNote: "about 15 to 16 years", homeRoom: "ground-2" },
  ],
  teachers: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"],
  // Two lessons are fixed (*), for example because a teacher is shared with another school.
  grid: {
    //     09:00   09:45   10:30    12:00    12:45   13:30
    "6a": "sci-G   bgs-H   mat-E*   ban-A    ict-I   eng-C",
    "6b": "ban-A   eng-C   bgs-H    mat-E    pe-J    sci-G",
    "7a": "ict-I   mat-E   eng-C    sci-G    ban-A   bgs-H",
    "7b": "bgs-H   ban-A   sci-G    pe-J     eng-C   mat-E",
    "8a": "eng-D   sci-G   bgs-B    mat-F    ban-B   ict-I",
    "8b": "mat-F   bgs-D   pe-J     ban-B    sci-F   eng-D",
    "9": "sci-E    ban-B   ict-I    eng-D    rel-H   mat-F",
    "10": "ban-B   pe-J    mat-F    rel-I*   eng-D   sci-J",
  },
});

const villageSchool = buildSchool({
  name: "Sample Village School",
  note: "Made-up example of a small rural school with no fans and no electricity in the classrooms.",
  rooms: [
    { id: "tin-1", name: "Tin Room 1", ...metal, vent: "medium", shade: 0.2, capacity: 40, fans: false, power: false },
    { id: "tin-2", name: "Tin Room 2", ...metal, vent: "low", shade: 0.1, capacity: 36, fans: false, power: false },
    { id: "brick", name: "Brick Room", ...groundFloor, vent: "medium", shade: 0.4, capacity: 36, fans: false, power: false },
    { id: "thatch", name: "Thatch Room", type: "thatch-or-insulated", kind: "classroom", vent: "high", shade: 0.5, capacity: 32, fans: false, power: false },
    { id: "tree", name: "Under the Big Tree", type: "outdoor-shade", kind: "outdoor", vent: "high", shade: 0.8, capacity: 45, fans: false, power: false },
  ],
  classes: [
    { id: "c2", name: "Class 2", size: 36, ageNote: "about 7 to 8 years", homeRoom: "tin-1" },
    { id: "c3", name: "Class 3", size: 33, ageNote: "about 8 to 9 years", homeRoom: "tin-2" },
    { id: "c4", name: "Class 4", size: 29, ageNote: "about 9 to 10 years", homeRoom: "brick" },
    { id: "c5", name: "Class 5", size: 24, ageNote: "about 10 to 11 years", homeRoom: "thatch" },
  ],
  teachers: ["A", "B", "C", "D", "E"],
  grid: {
    //     09:00   09:45   10:30   12:00   12:45   13:30
    c2: "eng-B   mat-C   ban-A   bgs-B   pe-E    sci-D",
    c3: "ban-A   art-E   eng-B   sci-D   bgs-C   mat-C",
    c4: "mat-C   ban-A   bgs-E   pe-E    sci-D   eng-B",
    c5: "sci-D*  eng-B   agr-D   mat-C   ban-A   art-E",
  },
});

export const SCHOOLS = [
  { id: "city", label: "City school (8 classes, tin and concrete rooms)", school: cityHighSchool },
  { id: "village", label: "Village school (4 classes, no fans)", school: villageSchool },
];
