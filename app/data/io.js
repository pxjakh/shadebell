// Files in and out: a whole school as JSON, or one table (rooms, classes, teachers, lessons) as CSV.
// Works on text only. The interface does the file picking and downloading. Nothing here throws on bad input.
import { parseCsv, toCsv } from "./csv.js";
import { validateSchool } from "../engine/validate.js";

const MAX_TEXT_LENGTH = 2_000_000;

// ---- JSON ----

export const schoolToJson = (school) => `${JSON.stringify(school, null, 2)}\n`;

/** -> { ok, school, errors, warnings }. school is null unless ok. */
export function schoolFromJson(text) {
  const failed = (message) => ({ ok: false, school: null, errors: [{ path: "", message }], warnings: [] });
  if (typeof text !== "string" || !text.trim()) return failed("The file is empty.");
  if (text.length > MAX_TEXT_LENGTH) return failed("The file is too large to be a ShadeBell school.");
  let school;
  try {
    school = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (err) {
    return failed(`This is not a ShadeBell school file. It could not be read as JSON (${err.message}).`);
  }
  const checked = validateSchool(school);
  return { ...checked, school: checked.ok ? school : null };
}

// ---- CSV ----

// A cell that starts like a formula would run when the file is opened in a spreadsheet, so text cells
// get a leading ' on export. A cell that already looks escaped gets one more, so import can undo it exactly.
const FORMULA_START = /^'*[=+\-@\t\r\n＝＋－＠]/;
const guard = (s) => (FORMULA_START.test(s) ? `'${s}` : s);
const unguard = (s) => (s[0] === "'" && FORMULA_START.test(s) ? s.slice(1) : s);

const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

// Each reader returns the value, or throws a message that is reported with its line and column.
const text = { write: (v) => guard(String(v ?? "")), read: (s) => unguard(s) };
const id = { write: text.write, read: (s) => unguard(s.trim()) };
const word = { write: text.write, read: (s) => s.trim().toLowerCase() };
const number = {
  write: (v) => (typeof v === "number" ? String(v) : text.write(v)),
  read(s) {
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s.trim())) return Number(s);
    if (/^[+-]?\d+,\d+$/.test(s.trim())) throw new Error(`"${s}" uses a comma. Write decimals with a point, like 0.5.`);
    throw new Error(`"${s}" is not a number.`);
  },
};
const yesNo = {
  write: (v) => (v ? "yes" : "no"),
  read(s) {
    const v = s.trim().toLowerCase();
    if (["yes", "y", "true", "1"].includes(v)) return true;
    if (["no", "n", "false", "0"].includes(v)) return false;
    throw new Error(`"${s}" must be yes or no.`);
  },
};
const time = {
  write: (v) => (Number.isInteger(v) && v >= 0 && v < 1440 ? clock(v) : text.write(v)),
  read(s) {
    const m = /^(\d{1,2}):(\d{2})(?::00)?\s*(am|pm)?$/i.exec(s.trim());
    if (m) {
      const half = m[3]?.toLowerCase();
      let hour = Number(m[1]);
      if (Number(m[2]) < 60 && hour < 24 && (!half || (hour >= 1 && hour <= 12))) {
        if (half) hour = (hour % 12) + (half === "pm" ? 12 : 0);
        return hour * 60 + Number(m[2]);
      }
    }
    throw new Error(`"${s}" is not a time. Write it like 09:45.`);
  },
};

// [column, type, value when the cell or column is empty]. Columns without a third entry are required.
const TABLES = {
  rooms: [
    ["id", id], ["name", text], ["type", word], ["vent", word, "medium"], ["shade", number, 0], ["capacity", number],
    ["fans", yesNo, false], ["power", yesNo, false], ["kind", word, "classroom"], ["calibrationC", number, 0],
  ],
  classes: [["id", id], ["name", text], ["size", number], ["ageNote", text, ""]],
  teachers: [["id", id], ["name", text]],
  lessons: [
    ["id", id], ["classId", id], ["teacherId", id], ["subject", text], ["start", time], ["roomId", id],
    ["needsPower", yesNo, false], ["active", yesNo, false], ["fixed", yesNo, false], ["needsKind", word, null],
  ],
};
export const CSV_TABLES = Object.keys(TABLES);

function tableToCsv(table, rows) {
  const columns = TABLES[table];
  return toCsv([
    columns.map(([name]) => name),
    ...rows.map((row) => columns.map(([name, type]) => (row[name] === null || row[name] === undefined ? "" : type.write(row[name])))),
  ]);
}

/** -> { ok, rows, errors, warnings }. Error paths read like "line 4, capacity". */
function tableFromCsv(table, csv) {
  const errors = [];
  const warnings = [];
  const fail = (path, message) => {
    errors.push({ path, message });
    return { ok: false, rows: [], errors, warnings };
  };
  if (typeof csv !== "string" || !csv.trim()) return fail("", "The file is empty.");
  if (csv.length > MAX_TEXT_LENGTH) return fail("", "The file is too large.");
  if (/^PK\x03\x04|\0/.test(csv)) return fail("", "This looks like an Excel workbook, not a CSV file. In Excel, use Save As and choose CSV.");

  // Spreadsheets in many countries save CSV with semicolons, and pasted cells have tabs.
  const headerLine = csv.replace(/^\uFEFF/, "").trimStart().split(/[\r\n]/, 1)[0];
  const delimiter = [",", ";", "\t"].reduce((a, b) => (headerLine.split(b).length > headerLine.split(a).length ? b : a));
  let lines;
  try {
    lines = parseCsv(csv, { delimiter, lineNumbers: true });
  } catch (err) {
    return fail("", err.message);
  }

  const columns = TABLES[table];
  const known = new Map(columns.map(([name]) => [name.toLowerCase(), name]));
  const position = new Map();
  const [header, ...body] = lines;
  header.cells.forEach((cell, i) => {
    const title = cell.trim();
    const name = known.get(title.toLowerCase());
    if (!name) {
      if (title) warnings.push({ path: `line ${header.line}`, message: `The column "${title.slice(0, 60)}" is not used and was skipped.` });
    } else if (position.has(name)) errors.push({ path: `line ${header.line}`, message: `The column "${name}" appears twice.` });
    else position.set(name, i);
  });
  const missing = columns.filter((c) => c.length < 3 && !position.has(c[0])).map((c) => c[0]);
  if (missing.length) {
    return fail(`line ${header.line}`, `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. The first line must name the columns: ${columns.map((c) => c[0]).join(", ")}.`);
  }

  const rows = [];
  const firstLine = new Map();
  for (const { line, cells } of body) {
    if (cells.every((c) => !c.trim())) continue;
    if (cells.length > header.cells.length && cells.slice(header.cells.length).some((c) => c.trim())) {
      errors.push({ path: `line ${line}`, message: `This line has ${cells.length} cells, but there are ${header.cells.length} columns. Put quotes around text that contains "${delimiter}".` });
      continue;
    }
    const row = {};
    for (const [name, type, fallback] of columns) {
      const cell = cells[position.get(name)] ?? "";
      try {
        if (cell.trim()) row[name] = type.read(cell);
        else if (fallback !== undefined) row[name] = fallback;
        else throw new Error("This cell is empty.");
      } catch (err) {
        errors.push({ path: `line ${line}, ${name}`, message: err.message });
      }
    }
    if (row.id !== undefined) {
      if (firstLine.has(row.id)) errors.push({ path: `line ${line}, id`, message: `The id "${row.id}" is already used on line ${firstLine.get(row.id)}.` });
      else firstLine.set(row.id, line);
    }
    rows.push(row);
  }
  if (!rows.length && !errors.length) errors.push({ path: "", message: "There are no rows under the column names." });
  if (errors.length > 100) errors.splice(100, Infinity, { path: "", message: "There are more problems than can be listed. Fix these first." });
  return { ok: !errors.length, rows: errors.length ? [] : rows, errors, warnings };
}

export const roomsToCsv = (rooms) => tableToCsv("rooms", rooms);
export const classesToCsv = (classes) => tableToCsv("classes", classes);
export const teachersToCsv = (teachers) => tableToCsv("teachers", teachers);
export const lessonsToCsv = (lessons) => tableToCsv("lessons", lessons);
export const roomsFromCsv = (csv) => tableFromCsv("rooms", csv);
export const classesFromCsv = (csv) => tableFromCsv("classes", csv);
export const teachersFromCsv = (csv) => tableFromCsv("teachers", csv);
export const lessonsFromCsv = (csv) => tableFromCsv("lessons", csv);

/**
 * Replaces one table ("rooms", "classes", "teachers" or "lessons") of a school with a CSV file and
 * checks the whole result, so a lesson naming an unknown room is caught.
 * -> { ok, school, errors, warnings }. school is a new object, or null unless ok. The input is not changed.
 */
export function importCsv(school, table, csv) {
  if (!Object.hasOwn(TABLES, table)) throw new TypeError(`Unknown table "${table}"`);
  const read = tableFromCsv(table, csv);
  if (!read.ok) return { ok: false, school: null, errors: read.errors, warnings: read.warnings };
  const next = { ...school, [table]: read.rows };
  const checked = validateSchool(next);
  return { ok: checked.ok, school: checked.ok ? next : null, errors: checked.errors, warnings: [...read.warnings, ...checked.warnings] };
}
