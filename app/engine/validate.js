// Checks untrusted school and weather data before it reaches the planner.
// Never throws on any JSON value. Messages are written for the person who typed the data.
import { isIsoDate } from "./weather.js";

export const ROOM_TYPE_KEYS = ["metal-roof", "concrete-top-floor", "concrete-ground-floor", "thatch-or-insulated", "outdoor-shade"];
export const LIMITS = {
  rooms: 60,
  classes: 60,
  teachers: 200,
  lessons: 800,
  idLength: 64,
  textLength: 120,
  noteLength: 2000,
  values: 50000, // objects, lists and single values in one file
  depth: 12,
  messages: 100, // messages reported in each list
};

const ROOM_KINDS = ["classroom", "lab", "hall", "outdoor"];
const VENTS = ["low", "medium", "high"];
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined);
const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

function show(v) {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "a list";
  if (typeof v === "object") return "an object";
  if (typeof v === "string") return `"${v.length > 40 ? `${v.slice(0, 40)}…` : v}"`;
  return String(v);
}

function makeReport() {
  const errors = [];
  const warnings = [];
  const add = (list) => (path, message) => {
    if (list.length < LIMITS.messages) list.push({ path, message });
    else if (list.length === LIMITS.messages) list.push({ path: "", message: "There are more problems than can be listed. Fix these first." });
  };
  return { error: add(errors), warn: add(warnings), result: () => ({ ok: errors.length === 0, errors, warnings }) };
}

/** Rejects unsafe keys, runaway nesting and huge input. Returns false when checking should stop here. */
function checkShape(root, report) {
  const stack = [{ value: root, path: "", depth: 0 }];
  let count = 0;
  let safe = true;
  while (stack.length) {
    const { value, path, depth } = stack.pop();
    if (typeof value !== "object" || value === null) continue;
    if (depth > LIMITS.depth) {
      report.error(path, "The data is nested too deeply to be a ShadeBell file.");
      return false;
    }
    const keys = Object.keys(value);
    count += keys.length;
    if (count > LIMITS.values) {
      report.error("", `The data is too large: more than ${LIMITS.values} values.`);
      return false;
    }
    for (const key of keys) {
      const childPath = Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key.slice(0, 60)}` : key.slice(0, 60);
      if (UNSAFE_KEYS.has(key)) {
        report.error(childPath, `"${key}" is not allowed as a field name.`);
        safe = false;
      } else stack.push({ value: value[key], path: childPath, depth: depth + 1 });
    }
  }
  return safe;
}

/** Field readers that report a problem and return undefined, or return the good value. */
function fieldReader(obj, base, report) {
  const at = (key) => (base ? `${base}.${key}` : key);
  const fail = (key, message) => void report.error(at(key), message);
  return {
    at,
    text(key, label, { max = LIMITS.textLength, optional = false } = {}) {
      const v = own(obj, key);
      if (v === undefined && optional) return undefined;
      if (typeof v !== "string") return fail(key, `${label} must be text, but found ${show(v)}.`);
      if (!optional && !v.trim()) return fail(key, `${label} is empty.`);
      if (v.length > max) return fail(key, `${label} is too long (${v.length} characters, at most ${max}).`);
      return v;
    },
    id(key, label) {
      const v = own(obj, key);
      if (typeof v !== "string" || !v.trim()) return fail(key, `${label} is missing. It must be a short text code.`);
      if (v.length > LIMITS.idLength) return fail(key, `${label} is too long (at most ${LIMITS.idLength} characters).`);
      if (v !== v.trim()) return fail(key, `${label} ${show(v)} has a space at the start or end.`);
      if (v in Object.prototype || UNSAFE_KEYS.has(v)) return fail(key, `${label} ${show(v)} is a reserved word. Please choose another.`);
      return v;
    },
    number(key, label, min, max, { whole = false, optional = false, unit = "", hint = "" } = {}) {
      const v = own(obj, key);
      if (v === undefined && optional) return undefined;
      if (typeof v !== "number" || !Number.isFinite(v)) return fail(key, `${label} must be a number, but found ${show(v)}.`);
      if (v < min || v > max) return fail(key, `${label} must be between ${min} and ${max}${unit}, but is ${v}.${v > max ? hint : ""}`);
      if (whole && !Number.isInteger(v)) return fail(key, `${label} must be a whole number, but is ${v}.`);
      return v;
    },
    bool(key, label) {
      const v = own(obj, key);
      if (typeof v !== "boolean") return fail(key, `${label} must be true or false, but found ${show(v)}.`);
      return v;
    },
    oneOf(key, label, options) {
      const v = own(obj, key);
      if (!options.includes(v)) return fail(key, `${label} must be one of ${options.map((o) => o ?? "null").join(", ")}, but found ${show(v)}.`);
      return v;
    },
  };
}

/** Checks a list and each item's id. Returns the items that are objects, as { item, path, id, read }. */
function readList(obj, key, noun, max, report) {
  const list = own(obj, key);
  if (!Array.isArray(list)) {
    report.error(key, `The list of ${key} is missing.`);
    return [];
  }
  if (!list.length) report.error(key, `Add at least one ${noun}.`);
  if (list.length > max) {
    report.error(key, `There are ${list.length} ${key}. ShadeBell handles at most ${max}.`);
    return [];
  }
  const firstPath = new Map();
  const entries = [];
  list.forEach((item, i) => {
    const path = `${key}[${i}]`;
    if (!isObject(item)) return report.error(path, `This ${noun} must be an object, but found ${show(item)}.`);
    const read = fieldReader(item, path, report);
    const id = read.id("id", `The ${noun} id`);
    if (id !== undefined) {
      if (firstPath.has(id)) report.error(read.at("id"), `The ${noun} id ${show(id)} is used twice. It is already used by ${firstPath.get(id)}.`);
      else firstPath.set(id, path);
    }
    entries.push({ item, path, id, read });
  });
  return entries;
}

function checkSettings(school, report) {
  const settings = own(school, "settings");
  if (!isObject(settings)) return void report.error("settings", "The school day settings are missing.");
  const read = fieldReader(settings, "settings", report);
  const s = {
    periodMin: read.number("periodMin", "Lesson length", 10, 180, { whole: true, unit: " minutes" }),
    earliestStart: read.number("earliestStart", "Earliest start", 0, 1439, { whole: true, unit: " minutes after midnight" }),
    latestEnd: read.number("latestEnd", "Latest end", 1, 1440, { whole: true, unit: " minutes after midnight" }),
    maxRun: read.number("maxRun", "Most lessons in a row", 1, 20, { whole: true }),
    maxGap: read.number("maxGap", "Most free periods in a row", 0, 20, { whole: true }),
    hotLimitC: read.number("hotLimitC", "The hot limit", 20, 60, { unit: " °C", hint: " Enter °C, not °F." }),
    severeLimitC: read.number("severeLimitC", "The severe limit", 20, 80, { unit: " °C", hint: " Enter °C, not °F." }),
  };
  if (s.hotLimitC > s.severeLimitC) report.error("settings.severeLimitC", "The severe limit must not be below the hot limit.");
  if (s.hotLimitC < 27 || s.hotLimitC > 50) report.warn("settings.hotLimitC", `A hot limit of ${s.hotLimitC} °C is unusual. The usual value is 39.4 °C.`);
  if ([s.periodMin, s.earliestStart, s.latestEnd].includes(undefined)) return undefined;
  if (s.latestEnd < s.earliestStart + s.periodMin) {
    return void report.error("settings.latestEnd", "The day ends before a single lesson can fit. Check the earliest start and latest end.");
  }
  return s;
}

/** School JSON -> { ok, errors: [{ path, message }], warnings: [{ path, message }] } */
export function validateSchool(obj) {
  const report = makeReport();
  if (!isObject(obj)) {
    report.error("", `A school must be an object, but found ${show(obj)}.`);
    return report.result();
  }
  if (!checkShape(obj, report)) return report.result();

  const read = fieldReader(obj, "", report);
  if (own(obj, "schemaVersion") !== 1) report.error("schemaVersion", `This file has version ${show(own(obj, "schemaVersion"))}. This app reads version 1.`);
  read.text("name", "The school name");
  read.text("note", "The note", { max: LIMITS.noteLength, optional: true });
  if (own(obj, "synthetic") !== undefined) read.bool("synthetic", "The made-up data mark (synthetic)");
  const settings = checkSettings(obj, report);

  const rooms = new Map();
  for (const { item, path, id, read: r } of readList(obj, "rooms", "room", LIMITS.rooms, report)) {
    r.text("name", "The room name");
    const type = r.oneOf("type", "Room type", ROOM_TYPE_KEYS);
    r.oneOf("vent", "Ventilation", VENTS);
    r.number("shade", "Shade", 0, 1, { hint: " Use 0 for no shade and 1 for full shade." });
    r.number("capacity", "Room capacity", 1, 1000, { whole: true });
    const fans = r.bool("fans", "Fans");
    const power = r.bool("power", "Electricity (power)");
    const kind = r.oneOf("kind", "Room use (kind)", ROOM_KINDS);
    const calibration = r.number("calibrationC", "Room correction", -15, 15, { optional: true, unit: " °C" });
    if (Math.abs(calibration) > 6) report.warn(`${path}.calibrationC`, `A correction of ${calibration} °C is large. Check the thermometer reading.`);
    if (fans && power === false) report.warn(`${path}.fans`, `${show(item.name)} has fans but no electricity.`);
    if (type && kind && (type === "outdoor-shade") !== (kind === "outdoor")) {
      report.warn(`${path}.kind`, `${show(item.name)} is marked as outdoors in only one of its type and its use.`);
    }
    if (id !== undefined && !rooms.has(id)) rooms.set(id, item);
  }
  const roomList = [...rooms.values()];
  const biggestRoom = Math.max(0, ...roomList.map((r) => (Number.isFinite(r.capacity) ? r.capacity : 0)));

  const classes = new Map();
  for (const { item, path, id, read: r } of readList(obj, "classes", "class", LIMITS.classes, report)) {
    r.text("name", "The class name");
    const size = r.number("size", "Class size", 1, 500, { whole: true });
    r.text("ageNote", "The age note", { optional: true });
    if (size > biggestRoom && biggestRoom > 0) {
      report.warn(`${path}.size`, `${show(item.name)} has ${size} students, more than any room holds (${biggestRoom}).`);
    }
    if (id !== undefined && !classes.has(id)) classes.set(id, item);
  }

  const teachers = new Set();
  for (const { id, read: r } of readList(obj, "teachers", "teacher", LIMITS.teachers, report)) {
    r.text("name", "The teacher name");
    if (id !== undefined) teachers.add(id);
  }

  const booked = new Map();
  const classesTaught = new Set();
  for (const { item, path, read: r } of readList(obj, "lessons", "lesson", LIMITS.lessons, report)) {
    r.text("subject", "The subject");
    const needsPower = r.bool("needsPower", "Needs electricity");
    r.bool("active", "Physical activity");
    r.bool("fixed", "Fixed time");
    const needsKind = r.oneOf("needsKind", "Special room needed", [null, "lab", "hall", "outdoor"]);
    const reference = (key, noun, known) => {
      const id = r.id(key, `The ${noun}`);
      if (id === undefined) return undefined;
      if (known.has(id)) return id;
      return void report.error(`${path}.${key}`, `There is no ${noun} with the id ${show(id)}.`);
    };
    const classId = reference("classId", "class", classes);
    const teacherId = reference("teacherId", "teacher", teachers);
    const roomId = reference("roomId", "room", rooms);
    if (classId) classesTaught.add(classId);

    const start = r.number("start", "The start time", 0, 1439, { whole: true, unit: " minutes after midnight" });
    let onGrid = false;
    if (start !== undefined && settings) {
      const { earliestStart, latestEnd, periodMin } = settings;
      if (start < earliestStart || start + periodMin > latestEnd) {
        report.error(`${path}.start`, `This lesson starts at ${clock(start)}, outside the school day (${clock(earliestStart)} to ${clock(latestEnd)}).`);
      } else if ((start - earliestStart) % periodMin) {
        const before = start - ((start - earliestStart) % periodMin);
        report.error(`${path}.start`, `A start of ${clock(start)} does not match the ${periodMin}-minute periods. The nearest are ${clock(before)} and ${clock(before + periodMin)}.`);
      } else onGrid = true;
    }

    // Problems in the timetable itself. The planner can still work with these, so they are warnings.
    const room = rooms.get(roomId);
    if (room) {
      const cls = classes.get(classId);
      if (cls && cls.size > room.capacity) report.warn(`${path}.roomId`, `${show(cls.name)} (${cls.size} students) does not fit in ${show(room.name)} (${room.capacity}).`);
      if (needsPower && room.power === false) report.warn(`${path}.roomId`, `This lesson needs electricity, but ${show(room.name)} has none.`);
      if (needsKind && room.kind !== needsKind) report.warn(`${path}.roomId`, `This lesson needs a room of kind "${needsKind}", but ${show(room.name)} is not one.`);
    }
    if (needsKind && !roomList.some((x) => x.kind === needsKind)) report.warn(`${path}.needsKind`, `The school has no room of kind "${needsKind}".`);
    if (onGrid) {
      for (const [noun, id] of [["class", classId], ["teacher", teacherId], ["room", roomId]]) {
        if (id === undefined) continue;
        const key = JSON.stringify([noun, id, start]);
        if (booked.has(key)) report.warn(`${path}.start`, `The ${noun} ${show(id)} is already booked at ${clock(start)} by ${booked.get(key)}.`);
        else booked.set(key, path);
      }
    }
  }
  if (classesTaught.size) {
    [...classes.keys()].forEach((id) => {
      if (!classesTaught.has(id)) report.warn("lessons", `The class ${show(id)} has no lessons.`);
    });
  }
  return report.result();
}

/** Weather JSON -> { ok, errors, warnings } */
export function validateWeather(obj) {
  const report = makeReport();
  if (!isObject(obj)) {
    report.error("", `Weather must be an object, but found ${show(obj)}.`);
    return report.result();
  }
  if (!checkShape(obj, report)) return report.result();

  const read = fieldReader(obj, "", report);
  read.id("id", "The weather id");
  read.text("label", "The weather label");
  read.text("source", "The weather source", { max: LIMITS.noteLength });
  read.bool("observed", "The observed mark");
  if (!isIsoDate(own(obj, "date"))) report.error("date", `The date must be a real date written YYYY-MM-DD, but found ${show(own(obj, "date"))}.`);
  read.number("latDeg", "Latitude", -90, 90);
  const sunrise = read.number("sunrise", "Sunrise", 0, 1440, { unit: " minutes after midnight" });
  const sunset = read.number("sunset", "Sunset", 0, 1440, { unit: " minutes after midnight" });
  if (sunrise > sunset) report.error("sunset", "Sunset is before sunrise.");
  read.number("sunFactor", "Sun strength (sunFactor)", 0, 1, { hint: " Use 1 for a clear sky." });

  const hourly = own(obj, "hourly");
  if (!Array.isArray(hourly)) {
    report.error("hourly", "The hourly temperatures are missing.");
    return report.result();
  }
  if (hourly.length !== 24) report.error("hourly", `There must be exactly 24 hours, but found ${hourly.length}.`);
  const temps = [];
  let dewAbove = null;
  hourly.slice(0, 24).forEach((hour, i) => {
    const path = `hourly[${i}]`;
    if (!isObject(hour)) return report.error(path, `This hour must be an object, but found ${show(hour)}.`);
    const r = fieldReader(hour, path, report);
    if (own(hour, "h") !== i) report.error(`${path}.h`, `Hours must run from 0 to 23 in order. Expected ${i}, but found ${show(own(hour, "h"))}.`);
    if (Number.isFinite(own(hour, "tempC"))) temps.push(hour.tempC);
    const temp = r.number("tempC", "Temperature", -60, 60, { unit: " °C", hint: " Enter °C, not °F." });
    const dew = r.number("dewC", "Dew point", -90, 60, { unit: " °C", hint: " Enter °C, not °F." });
    if (dew > temp + 0.05) dewAbove ??= path;
  });
  const highest = Math.max(-Infinity, ...temps);
  const lowest = Math.min(Infinity, ...temps);
  if (highest > 50) {
    report.warn("hourly", `The highest temperature is ${highest}. That looks like Fahrenheit. ShadeBell needs °C.`);
  } else if (temps.length === 24 && highest - lowest > 30) {
    report.warn("hourly", `The temperature changes by ${Math.round(highest - lowest)} °C in one day. Please check the values.`);
  } else if (highest < 0) {
    report.warn("hourly", "Every hour is below freezing. Please check the values.");
  }
  if (dewAbove) report.warn(`${dewAbove}.dewC`, "The dew point is above the air temperature, which cannot happen. It will be treated as 100% humidity.");
  return report.result();
}
