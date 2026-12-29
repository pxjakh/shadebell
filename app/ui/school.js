// Editing the school. Every change is checked; the plan only ever uses a school that passed the check.
import { h, replace, clock, count, download, deg1, keepFocus } from "./dom.js";
import { validateSchool } from "../engine/validate.js";
import { roomAirSeries, ROOM_TYPES, STEP_MIN } from "../engine/roomModel.js";
import { slotGrid } from "../engine/planner.js";
import { schoolToJson, schoolFromJson, importCsv, roomsToCsv, classesToCsv, teachersToCsv, lessonsToCsv } from "../data/io.js";
import { SCHOOLS } from "../data/index.js";

const TABS = [["rooms", "Rooms"], ["classes", "Classes"], ["teachers", "Teachers"], ["lessons", "Lessons"], ["settings", "School day and limits"]];
const TO_CSV = { rooms: roomsToCsv, classes: classesToCsv, teachers: teachersToCsv, lessons: lessonsToCsv };
const KINDS = [["classroom", "Classroom"], ["lab", "Lab"], ["hall", "Hall"], ["outdoor", "Outdoors"]];
const VENTS = [["low", "Closed windows"], ["medium", "Some open"], ["high", "Wide open"]];
/** An empty box is stored as null; say so in words a person would use. */
const inspect = (school) => {
  const found = validateSchool(school);
  for (const e of found.errors) e.message = e.message.replace(/ must be (a number|text), but found null\.$/, " is empty.");
  return found;
};
const clone = (x) => JSON.parse(JSON.stringify(x));

export function createSchool(root, { onSchool, onSample, getWeather }) {
  let draft = null, check = null, tab = "rooms", classFilter = "";
  let undo = [];
  let fileNotes = [];

  const problems = h("div", { class: "problems", role: "status" });
  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "What to edit" });
  const panel = h("div", { class: "editor", "data-testid": "rooms-editor" });
  const undoButton = h("button", { type: "button", class: "plain-button", onclick: goBack }, "Undo");
  const name = h("input", { id: "school-name", autocomplete: "off", "data-path": "name", onchange: () => edit((s) => { s.name = name.value; }) });
  const sample = h("select", { id: "sample", onchange: () => { const id = sample.value; sample.value = ""; if (id) reset(id); } },
    h("option", { value: "" }, "Choose a sample"), SCHOOLS.map((s) => h("option", { value: s.id }, s.label)));
  const csvTools = h("div", { class: "file-row" });
  const lead = h("p", {});

  replace(root,
    h("div", { class: "head" }, h("h2", {}, "Make it your school"), lead),
    h("div", { class: "school-top" },
      h("label", { class: "inline grow", for: "school-name" }, "School name", name),
      h("label", { class: "inline", for: "sample" }, "Start again from a sample", sample), undoButton),
    problems, tabs, panel,
    h("div", { class: "files" }, h("h3", {}, "Files"),
      h("div", { class: "file-row" },
        h("button", { type: "button", class: "plain-button", onclick: () => download("shadebell-school.json", schoolToJson(draft), "application/json") }, "Save whole school"),
        filePick("Open whole school", "file-json", ".json,application/json", (text) => take(schoolFromJson(text)))),
      csvTools));

  function filePick(label, id, accept, use) {
    const input = h("input", { type: "file", id, accept, class: "file", onchange: async () => {
      const file = input.files[0];
      if (!file) return;
      try { use(await file.text()); } catch { fileNotes = [{ path: "", message: "This file could not be read." }]; report(); }
      input.value = "";
    } });
    return h("span", { class: "file-pick" }, input, h("label", { for: id, class: "plain-button" }, label));
  }

  function take(result) {
    fileNotes = result.ok ? [] : result.errors;
    if (result.ok) {
      push();
      draft = clone(result.school);
      commit();
      render();
    } else report("The file was not used. Nothing has changed.");
  }
  function push() { undo.push(clone(draft)); if (undo.length > 60) undo.shift(); }
  function goBack() {
    if (!undo.length) return;
    draft = undo.pop();
    fileNotes = [];
    commit();
    render();
  }
  function reset(id) {
    push();
    draft = clone(SCHOOLS.find((s) => s.id === id).school);
    fileNotes = [];
    onSample(id);
    commit();
    render();
  }
  function edit(change, redraw = false) {
    push();
    change(draft);
    fileNotes = [];
    commit();
    if (redraw) render();
  }
  function commit() {
    check = inspect(draft);
    report();
    onSchool(clone(draft), check.ok);
  }

  // "rooms[2].capacity" -> a place a person can find.
  function where(path) {
    const m = /^(\w+)\[(\d+)\]/.exec(path);
    if (!m) return "";
    const item = draft[m[1]]?.[m[2]];
    if (!item) return "";
    if (m[1] !== "lessons") return item.name || item.id;
    return `${draft.classes.find((c) => c.id === item.classId)?.name ?? "Lesson"} ${item.subject}`;
  }
  function report(note) {
    undoButton.disabled = !undo.length;
    for (const input of root.querySelectorAll("[data-path]")) {
      const found = check.errors.find((e) => e.path === input.dataset.path);
      if (found) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
      const cell = input.parentElement;
      cell.querySelector(":scope > .field-error")?.remove();
      input.removeAttribute("aria-describedby");
      if (found) {
        const id = `err-${found.path.replace(/\W+/g, "-")}`;
        cell.append(h("span", { class: "field-error", id }, found.message));
        input.setAttribute("aria-describedby", id);
      }
    }
    const list = (items, limit) => h("ul", {}, items.slice(0, limit).map((e) => h("li", {}, where(e.path) && h("b", {}, `${where(e.path)}: `), !where(e.path) && /^line/.test(e.path) && h("b", {}, `${e.path}: `), e.message)), items.length > limit && h("li", {}, `And ${items.length - limit} more.`));
    const offGrid = check.errors.some((e) => /^lessons\[\d+\]\.start$/.test(e.path));
    replace(problems,
      fileNotes.length > 0 && h("div", { class: "problem bad" }, h("p", {}, h("b", {}, note ?? "That file has problems.")), list(fileNotes, 8)),
      check.errors.length > 0 && h("div", { class: "problem bad" },
        h("p", {}, h("b", {}, `${count(check.errors.length, "thing")} to fix.`), " The board still shows your last working version."), list(check.errors, 6),
        offGrid && h("button", { type: "button", class: "plain-button", onclick: () => edit(fitLessons, true) }, "Fit lessons to the new times")),
      !check.errors.length && check.warnings.length > 0 && h("details", { class: "problem" }, h("summary", {}, `${count(check.warnings.length, "thing")} to check`), list(check.warnings, 20)));
  }

  /** Puts every lesson on the nearest free period of its class, keeping their order. */
  function fitLessons(s) {
    const { earliestStart, latestEnd, periodMin } = s.settings;
    if (!(periodMin > 0) || !(latestEnd >= earliestStart + periodMin)) return;
    const grid = slotGrid(s);
    for (const c of s.classes) {
      const list = s.lessons.filter((l) => l.classId === c.id).sort((a, b) => a.start - b.start);
      let from = 0;
      list.forEach((l, i) => {
        const last = grid.length - (list.length - i);
        let best = Math.min(from, grid.length - 1);
        for (let k = from; k <= last; k++) if (Math.abs(grid[k] - l.start) < Math.abs(grid[best] - l.start)) best = k;
        l.start = grid[best];
        from = best + 1;
      });
    }
  }

  const label = (text) => ({ "aria-label": text });
  const field = (path, item, key, props = {}) => h("input", { "data-path": path, value: item[key] ?? "", autocomplete: "off", ...props,
    onchange: (e) => edit(() => { item[key] = props.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value; }) });
  const choose = (path, item, key, options, props = {}, after = false) => {
    const s = h("select", { "data-path": path, ...props, onchange: () => edit(() => { item[key] = options[s.selectedIndex][0]; }, after) }, options.map(([v, text]) => h("option", { value: String(v) }, text)));
    s.selectedIndex = options.findIndex(([v]) => v === item[key]);
    return s;
  };
  const tick = (path, item, key, text) => h("label", { class: "tick" }, h("input", { type: "checkbox", "data-path": path, checked: !!item[key], "aria-label": text, onchange: (e) => edit(() => { item[key] = e.target.checked; }) }), h("span", { "aria-hidden": "true" }));
  const removeButton = (text, onclick) => h("button", { type: "button", class: "quiet", "aria-label": `Remove ${text}`, onclick }, "Remove");
  const table = (heads, rows) => h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Editable table" }, h("table", { class: "edit" }, h("thead", {}, h("tr", {}, heads.map((t) => h("th", { scope: "col" }, t || h("span", { class: "unseen" }, "Remove"))))), h("tbody", {}, rows)));
  const newId = (list, stem) => { let n = list.length + 1; while (list.some((x) => x.id === `${stem}-${n}`)) n++; return `${stem}-${n}`; };
  const addButton = (text, onclick) => h("button", { type: "button", class: "plain-button", onclick }, text);
  const used = (key, id) => draft.lessons.filter((l) => l[key] === id).length;
  const cannot = (message) => { fileNotes = [{ path: "", message }]; report("Not removed."); };

  function reading(room, i) {
    const now = getWeather();
    const temp = h("input", { type: "number", step: "0.1", id: `read-t-${i}`, inputmode: "decimal" });
    const time = h("input", { type: "time", value: "12:00", id: `read-h-${i}` });
    const out = h("p", { class: "hint", role: "status" });
    return h("details", { class: "reading" }, h("summary", {}, room.calibrationC ? `${room.calibrationC > 0 ? "+" : "−"}${Math.abs(room.calibrationC)} °C` : "Add reading"),
      h("div", { class: "reading-box" },
        h("p", { class: "hint" }, `Measure the empty room. The reading is compared with the model for ${now.observed ? "the observed day" : "the forecast"} now chosen, ${now.date}, so choose the day you measured first.`),
        h("label", { for: temp.id }, "Thermometer, °C", temp), h("label", { for: time.id }, "Time", time),
        h("button", { type: "button", class: "plain-button", onclick: () => {
          const c = temp.value === "" ? NaN : Number(temp.value);
          const m = /^(\d\d):(\d\d)/.exec(time.value);
          if (!(c >= 0 && c <= 60) || !m) { out.textContent = "Enter a temperature between 0 and 60 °C and a time."; return; }
          const model = roomAirSeries({ ...room, calibrationC: 0 }, now)[Math.floor((Number(m[1]) * 60 + Number(m[2])) / STEP_MIN) % 96];
          const by = Math.round((c - model) * 10) / 10;
          if (Math.abs(by) > 15) { out.textContent = `The model expects ${deg1(model)}. A difference of ${by} °C is too large to be right. Check the reading and the day.`; return; }
          edit(() => { room.calibrationC = by; });
          out.textContent = `The model expected ${deg1(model)}. This room is now corrected by ${by > 0 ? "+" : ""}${by} °C.`;
          out.closest("details").querySelector("summary").textContent = by ? `${by > 0 ? "+" : "−"}${Math.abs(by)} °C` : "Matches model";
        } }, "Use this reading"),
        room.calibrationC !== 0 && h("button", { type: "button", class: "quiet", onclick: () => edit(() => { room.calibrationC = 0; }, true) }, "Clear correction"),
        out));
  }

  const panels = {
    rooms: () => [
      table(["Name", "Building", "Used as", "Windows", "Shade, %", "Places", "Fans", "Electricity", "Thermometer", ""], draft.rooms.map((r, i) => {
        const p = `rooms[${i}]`;
        const shade = h("input", { type: "number", min: "0", max: "100", step: "5", "data-path": `${p}.shade`, value: Math.round(r.shade * 100), ...label(`Shade for ${r.name}, percent`), onchange: () => edit(() => { r.shade = shade.value === "" ? null : Number(shade.value) / 100; }) });
        return h("tr", {},
          h("td", {}, field(`${p}.name`, r, "name", { class: "wide", ...label("Room name") })),
          h("td", {}, choose(`${p}.type`, r, "type", Object.entries(ROOM_TYPES).map(([k, t]) => [k, t.label]), label(`Building type for ${r.name}`))),
          h("td", {}, choose(`${p}.kind`, r, "kind", KINDS, label(`Use of ${r.name}`))),
          h("td", {}, choose(`${p}.vent`, r, "vent", VENTS, label(`Windows in ${r.name}`))),
          h("td", {}, shade),
          h("td", {}, field(`${p}.capacity`, r, "capacity", { type: "number", min: "1", ...label(`Places in ${r.name}`) })),
          h("td", {}, tick(`${p}.fans`, r, "fans", `Fans in ${r.name}`)),
          h("td", {}, tick(`${p}.power`, r, "power", `Electricity in ${r.name}`)),
          h("td", {}, reading(r, i)),
          h("td", {}, removeButton(r.name, () => (used("roomId", r.id) ? cannot(`${r.name} is used by ${count(used("roomId", r.id), "lesson")}. Give those lessons another room first.`) : edit((s) => { s.rooms.splice(i, 1); }, true)))));
      })),
      addButton("Add a room", () => edit((s) => { s.rooms.push({ id: newId(s.rooms, "room"), name: `Room ${s.rooms.length + 1}`, type: "concrete-ground-floor", vent: "medium", shade: 0.3, capacity: 40, fans: false, power: false, kind: "classroom", calibrationC: 0 }); }, true)),
    ],
    classes: () => [
      table(["Class", "Students", "Age note", "Lessons", ""], draft.classes.map((c, i) => h("tr", {},
        h("td", {}, field(`classes[${i}].name`, c, "name", { class: "wide", ...label("Class name") })),
        h("td", {}, field(`classes[${i}].size`, c, "size", { type: "number", min: "1", ...label(`Students in ${c.name}`) })),
        h("td", {}, field(`classes[${i}].ageNote`, c, "ageNote", { class: "wide", ...label(`Age note for ${c.name}`) })),
        h("td", {}, String(used("classId", c.id))),
        h("td", {}, removeButton(`${c.name} and its lessons`, () => edit((s) => { s.classes.splice(i, 1); s.lessons = s.lessons.filter((l) => l.classId !== c.id); }, true)))))),
      h("p", { class: "hint" }, "Removing a class also removes its lessons. Undo brings both back."),
      addButton("Add a class", () => edit((s) => { s.classes.push({ id: newId(s.classes, "class"), name: `Class ${s.classes.length + 1}`, size: 35, ageNote: "" }); }, true)),
    ],
    teachers: () => [
      table(["Teacher", "Lessons", ""], draft.teachers.map((t, i) => h("tr", {},
        h("td", {}, field(`teachers[${i}].name`, t, "name", { class: "wide", ...label("Teacher name") })),
        h("td", {}, String(used("teacherId", t.id))),
        h("td", {}, removeButton(t.name, () => (used("teacherId", t.id) ? cannot(`${t.name} teaches ${count(used("teacherId", t.id), "lesson")}. Give those lessons another teacher first.`) : edit((s) => { s.teachers.splice(i, 1); }, true))))))),
      addButton("Add a teacher", () => edit((s) => { s.teachers.push({ id: newId(s.teachers, "teacher"), name: `Teacher ${s.teachers.length + 1}` }); }, true)),
    ],
    lessons: () => {
      if (!draft.classes.some((c) => c.id === classFilter)) classFilter = draft.classes[0]?.id ?? "";
      const filter = h("select", { id: "lesson-class", onchange: () => { classFilter = filter.value; render(); } }, draft.classes.map((c) => h("option", { value: c.id }, c.name)));
      filter.value = classFilter;
      const options = (list) => list.map((x) => [x.id, x.name]);
      const { earliestStart, latestEnd, periodMin } = draft.settings;
      const grid = periodMin > 0 && latestEnd > earliestStart ? slotGrid(draft) : [];
      const rows = draft.lessons.map((l, i) => ({ l, i })).filter(({ l }) => l.classId === classFilter).sort((a, b) => a.l.start - b.l.start);
      return [
        h("label", { class: "inline", for: "lesson-class" }, "Normal timetable of", filter),
        table(["Starts", "Subject", "Teacher", "Room", "Special room", "Needs power", "Exercise", "Fixed time", ""], rows.map(({ l, i }) => {
          const p = `lessons[${i}]`, times = grid.includes(l.start) ? grid : [...grid, l.start].sort((a, b) => a - b);
          return h("tr", {},
            h("td", {}, choose(`${p}.start`, l, "start", times.map((t) => [t, clock(t)]), label(`Start of ${l.subject}`), true)),
            h("td", {}, field(`${p}.subject`, l, "subject", { class: "wide", ...label("Subject") })),
            h("td", {}, choose(`${p}.teacherId`, l, "teacherId", options(draft.teachers), label(`Teacher for ${l.subject}`))),
            h("td", {}, choose(`${p}.roomId`, l, "roomId", options(draft.rooms), label(`Room for ${l.subject}`))),
            h("td", {}, choose(`${p}.needsKind`, l, "needsKind", [[null, "Any"], ["lab", "Lab"], ["hall", "Hall"], ["outdoor", "Outdoors"]], label(`Special room for ${l.subject}`))),
            h("td", {}, tick(`${p}.needsPower`, l, "needsPower", `${l.subject} needs electricity`)),
            h("td", {}, tick(`${p}.active`, l, "active", `${l.subject} is physical exercise`)),
            h("td", {}, tick(`${p}.fixed`, l, "fixed", `${l.subject} must keep its time`)),
            h("td", {}, removeButton(l.subject, () => edit((s) => { s.lessons.splice(i, 1); }, true))));
        })),
        addButton("Add a lesson", () => edit((s) => {
          const taken = new Set(s.lessons.filter((l) => l.classId === classFilter).map((l) => l.start));
          const free = grid.find((t) => t >= 540 && !taken.has(t)) ?? grid.find((t) => !taken.has(t)) ?? earliestStart;
          s.lessons.push({ id: newId(s.lessons, "lesson"), classId: classFilter, teacherId: s.teachers[0]?.id ?? "", subject: "New lesson", start: free, roomId: rows[0]?.l.roomId ?? s.rooms[0]?.id ?? "", needsPower: false, active: false, fixed: false, needsKind: null });
        }, true)),
      ];
    },
    settings: () => {
      const s = draft.settings;
      const time = (key, text, note) => { const id = `set-${key}`; const input = h("input", { type: "time", id, "data-path": `settings.${key}`, value: Number.isFinite(s[key]) ? clock(s[key]) : "", onchange: () => edit(() => { const m = /^(\d\d):(\d\d)/.exec(input.value); s[key] = m ? Number(m[1]) * 60 + Number(m[2]) : null; }) }); return h("div", { class: "setting" }, h("label", { for: id }, text), input, h("p", { class: "hint" }, note)); };
      const number = (key, text, note, step = "1") => h("div", { class: "setting" }, h("label", { for: `set-${key}` }, text), field(`settings.${key}`, s, key, { type: "number", step, id: `set-${key}` }), h("p", { class: "hint" }, note));
      return h("div", { class: "settings" },
        time("earliestStart", "Earliest start", "Choose a time that students and staff can really manage. Sleep, travel and meals are not in the model."),
        time("latestEnd", "Latest finish", "No lesson ends after this."),
        number("periodMin", "Lesson length, minutes", "All periods have the same length."),
        number("maxRun", "Most lessons in a row", "For one class, before a free period."),
        number("maxGap", "Most free periods in a row", "Keeps a class from waiting too long."),
        number("hotLimitC", "Too hot from, °C feels-like", "39.4 °C is the US National Weather Service “Danger” line, set for adults. It is not a safe line for children. You can set it lower.", "0.1"),
        number("severeLimitC", "Severe from, °C feels-like", "ShadeBell's own line, used for the darkest colour and the strongest warning.", "0.1"));
    },
  };

  const render = () => keepFocus(root, draw);
  function draw() {
    name.value = draft.name;
    lead.textContent = draft.synthetic === false ? "Changes replan the day at once and are kept on this device only." : "This sample school is made up. Change anything: the day replans at once, and your version is kept on this device only.";
    replace(tabs, TABS.map(([id, text]) => h("button", { type: "button", "aria-pressed": String(id === tab), onclick: () => { tab = id; render(); tabs.querySelector('[aria-pressed="true"]').focus(); } }, text)));
    panel.dataset.testid = tab === "settings" ? "settings-editor" : `${tab}-editor`;
    replace(panel, panels[tab]());
    csvTools.hidden = !TO_CSV[tab];
    if (TO_CSV[tab]) {
      const what = TABS.find(([id]) => id === tab)[1].toLowerCase();
      replace(csvTools,
        h("button", { type: "button", class: "plain-button", onclick: () => download(`shadebell-${tab}.csv`, TO_CSV[tab](draft[tab]), "text/csv") }, `Save ${what} for a spreadsheet`),
        filePick(`Open ${what} from a spreadsheet (CSV)`, "file-csv", ".csv,text/csv,text/plain", (text) => take(importCsv(draft, tab, text))));
    }
    report();
  }

  return {
    set(school) { draft = clone(school); check = inspect(draft); render(); },
    refresh: () => { if (tab === "rooms" && !panel.contains(document.activeElement)) render(); },
  };
}
