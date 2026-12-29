import test from "node:test";
import assert from "node:assert/strict";
import { SCHOOLS } from "../app/data/index.js";
import { parseCsv } from "../app/data/csv.js";
import { classesFromCsv, classesToCsv, CSV_TABLES, importCsv, lessonsFromCsv, lessonsToCsv, roomsFromCsv, roomsToCsv, schoolFromJson, schoolToJson, teachersFromCsv, teachersToCsv } from "../app/data/io.js";

const SCHOOL = SCHOOLS[0].school;
const HEADER = "id,name,type,vent,shade,capacity,fans,power,kind,calibrationC\n";

test("a school survives JSON export and import", () => {
  for (const { school } of SCHOOLS) assert.deepEqual(schoolFromJson(schoolToJson(school)), { ok: true, school, errors: [], warnings: [] });
  assert.equal(schoolFromJson(`\uFEFF${schoolToJson(SCHOOL)}`).ok, true);
});

test("bad JSON files give a message, not an exception", () => {
  for (const [text, message] of [["", /empty/], [null, /empty/], ["{oops", /could not be read/], ["x".repeat(2_000_001), /too large/], ["[1]", /must be an object/]]) {
    const r = schoolFromJson(text);
    assert.equal(r.ok, false);
    assert.equal(r.school, null);
    assert.match(r.errors[0].message, message);
  }
});

test("every table survives CSV export and import", () => {
  const write = { rooms: roomsToCsv, classes: classesToCsv, teachers: teachersToCsv, lessons: lessonsToCsv };
  const read = { rooms: roomsFromCsv, classes: classesFromCsv, teachers: teachersFromCsv, lessons: lessonsFromCsv };
  for (const { school } of SCHOOLS) {
    for (const table of CSV_TABLES) {
      const csv = write[table](school[table]);
      assert.deepEqual(read[table](csv), { ok: true, rows: school[table], errors: [], warnings: [] }, table);
      assert.deepEqual(importCsv(school, table, csv).school, school);
    }
  }
});

test("exported cells cannot run as spreadsheet formulas, and come back unchanged", () => {
  const names = ['=HYPERLINK("http://x","y")', "+1", "-1+2", "@SUM(A1)", "\t=1", "\r=1", "\n=1", "＝1+1", "'=1", "''=1", "'quoted'", 'a "b", c', "two\nlines", " spaced ", "plain"];
  const rows = names.map((name, i) => ({ ...SCHOOL.rooms[0], id: i % 2 ? `=id${i}` : `r${i}`, name, calibrationC: -1.5 }));
  const csv = roomsToCsv(rows);
  for (const [id, name] of parseCsv(csv)) assert.doesNotMatch(id + "\0" + name, /(^|\0)[=+\-@\t\r\n＝]/);
  assert.match(csv, /,-1\.5\r\n/, "real numbers stay numbers");
  assert.deepEqual(roomsFromCsv(csv).rows, rows);
});

test("files saved by spreadsheets are understood", () => {
  const semicolons = "\uFEFFID;Name;Type;Capacity;Fans\r\nr1;Room, big;Metal-Roof;40;TRUE\r\n;;;;\r\n";
  const r = roomsFromCsv(semicolons);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.rows, [{ id: "r1", name: "Room, big", type: "metal-roof", vent: "medium", shade: 0, capacity: 40, fans: true, power: false, kind: "classroom", calibrationC: 0 }]);
  const start = (s) => lessonsFromCsv(`id,classId,teacherId,subject,start,roomId\nl,c,t,Maths,${s},r\n`);
  for (const [s, min] of [["09:45", 585], ["9:45", 585], ["09:45:00", 585], ["1:30 PM", 810], ["12:00 am", 0]]) assert.equal(start(s).rows[0]?.start, min, s);
  for (const s of ["25:00", "9:75", "13:00 pm", "nine", "540"]) assert.match(start(s).errors[0].message, /not a time/, s);
});

test("CSV mistakes are reported with line and column", () => {
  const first = (csv) => roomsFromCsv(csv).errors[0];
  assert.match(first("").message, /empty/);
  assert.match(first("PK\x03\x04junk").message, /Excel workbook/);
  assert.match(first("id,name\nr1,Room\n").message, /Missing columns: type, capacity/);
  assert.match(first(HEADER).message, /no rows/);
  assert.match(first(`${HEADER}"r1,oops\n`).message, /never closed/);
  assert.deepEqual(first(`${HEADER}r1,A,metal-roof,low,0.1,40,yes,yes,classroom,0\n\nr2,B,metal-roof,low,0.1,many,yes,yes,classroom,0\n`), { path: "line 4, capacity", message: '"many" is not a number.' });
  assert.deepEqual(first(`${HEADER}r1,A,metal-roof,low,0.1,40,maybe,yes,classroom,0\n`), { path: "line 2, fans", message: '"maybe" must be yes or no.' });
  assert.match(first(`${HEADER}r1,,metal-roof,low,0.1,40,yes,yes,classroom,0\n`).message, /cell is empty/);
  assert.match(first(`${HEADER}r1,A,metal-roof,low,"0,1",40,yes,yes,classroom,0\n`).message, /point, like 0\.5/);
  assert.match(first(`${HEADER}r1,A, big,metal-roof,low,0.1,40,yes,yes,classroom,0\n`).message, /quotes around/);
  const row = "r1,A,metal-roof,low,0.1,40,yes,yes,classroom,0\n";
  assert.match(first(HEADER + row + row).message, /already used on line 2/);
  assert.match(roomsFromCsv(`extra,${HEADER}x,${row}`).warnings[0].message, /"extra" is not used/);
});

test("importing one table checks it against the rest of the school", () => {
  const before = structuredClone(SCHOOL);
  const r = importCsv(SCHOOL, "rooms", roomsToCsv(SCHOOL.rooms.slice(1)));
  assert.equal(r.ok, false);
  assert.equal(r.school, null);
  assert.match(r.errors[0].message, /no room with the id "shed-1"/);
  assert.deepEqual(SCHOOL, before);
  assert.throws(() => importCsv(SCHOOL, "constructor", ""), TypeError);
});
