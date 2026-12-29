// The sheet for the noticeboard and a short text for each class.
import { h, replace, clock, longDate, deg } from "./dom.js";
import { planName } from "./plans.js";
import { brokenRules } from "./changes.js";

export function classRows(view, classId) {
  const { school, shown } = view;
  const rooms = new Map(school.rooms.map((r) => [r.id, r]));
  const cells = new Map(shown.score.cells.map((c) => [c.lessonId, c]));
  const { periodMin } = school.settings;
  return school.lessons.filter((l) => l.classId === classId).map((l) => {
    const c = cells.get(l.id);
    const moved = c.held && (c.start !== l.start || c.roomId !== l.roomId);
    return { lesson: l, start: c.start, end: c.start + periodMin, room: rooms.get(c.roomId).name, held: c.held, hot: c.hot, feelsC: c.feelsC, moved,
      was: moved ? [c.start !== l.start && clock(l.start), c.roomId !== l.roomId && rooms.get(l.roomId).name].filter(Boolean).join(", ") : "",
      teacher: school.teachers.find((t) => t.id === l.teacherId).name };
  }).sort((a, b) => a.start - b.start);
}

export function smsFor(view, cls) {
  const rows = classRows(view, cls.id);
  const held = rows.filter((r) => r.held), off = rows.filter((r) => !r.held);
  const list = held.map((r) => `${clock(r.start)} ${r.lesson.subject}, ${r.room}`).join("; ");
  return `${cls.name}, ${view.planId === "normal" ? "normal timetable" : "new timetable"} for ${dayName(view)}: ${list || "no lessons"}.${off.length ? ` Not held: ${off.map((r) => r.lesson.subject).join(", ")}.` : ""} Bring water.`;
}

const dayName = ({ weather }) => longDate(weather.date);

function sheet(view, cls) {
  const { school, planId } = view;
  const rows = classRows(view, cls.id);
  const held = rows.filter((r) => r.held);
  return h("article", { class: "sheet" },
    h("p", { class: "s-school" }, school.name),
    h("h3", {}, cls.name),
    h("p", { class: "s-day" }, `${planId === "normal" ? "Normal timetable" : "Changed timetable"}, ${dayName(view)}`),
    held.length && h("p", { class: "s-start" }, "First lesson ", h("b", {}, clock(held[0].start)), ", last lesson ends ", h("b", {}, clock(held.at(-1).end))),
    h("table", {},
      h("thead", {}, h("tr", {}, ["Time", "Lesson", "Room", "Teacher"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, rows.map((r) => h("tr", { class: r.held ? "" : "off" },
        h("td", { class: "s-time" }, r.held ? clock(r.start) : clock(r.lesson.start)),
        h("td", {}, h("b", {}, r.lesson.subject), !r.held && " (not held)", r.moved && h("span", { class: "s-was" }, `Moved. Was ${r.was}`), r.hot && h("span", { class: "s-was" }, "Hot lesson: drink water and rest")),
        h("td", { class: "s-room" }, r.held ? r.room : "None"), h("td", {}, r.teacher))))),
    h("p", { class: "s-foot" }, "Bring water. Tell a teacher at once if you feel dizzy or sick. Made with ShadeBell from estimated room heat."));
}

export function createNotice(root, { onMove }) {
  let view = null, chosen = "";
  const pick = h("select", { id: "notice-class", onchange: () => { chosen = pick.value; render(); } });
  const sheets = h("div", { class: "sheets", tabindex: "0", role: "region", "aria-label": "Pages to print" });
  const text = h("textarea", { id: "sms", rows: "6", readonly: true });
  const said = h("p", { class: "hint", role: "status" });
  const lead = h("p", {});
  const move = h("button", { type: "button", class: "plain-button", onclick: onMove }, "Use the ShadeBell plan");
  replace(root, h("div", { class: "notice-grid" },
    h("div", { class: "notice-tools" },
      h("h2", {}, "Put it on the noticeboard"), lead, move,
      h("label", { class: "inline", for: "notice-class" }, "Class", pick),
      h("button", { type: "button", class: "primary", "data-testid": "print-notice", onclick: () => window.print() }, "Print"),
      h("label", { for: "sms" }, "Short text for this class"), text,
      h("button", { type: "button", class: "plain-button", onclick: copy }, "Copy text"), said),
    sheets));

  async function copy() {
    try {
      await navigator.clipboard.writeText(text.value);
      said.textContent = "Copied.";
    } catch {
      text.focus();
      text.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      said.textContent = ok ? "Copied." : "The text is selected. Copy it with your keyboard or menu.";
    }
  }

  function render() {
    const { school, planId } = view;
    if (chosen !== "all" && !school.classes.some((c) => c.id === chosen)) chosen = school.classes[0].id;
    replace(pick, school.classes.map((c) => h("option", { value: c.id }, c.name)), h("option", { value: "all" }, "All classes, one page each"));
    pick.value = chosen;
    const list = chosen === "all" ? school.classes : school.classes.filter((c) => c.id === chosen);
    replace(sheets, list.map((c) => sheet(view, c)));
    text.value = list.map((c) => smsFor(view, c)).join("\n\n");
    lead.textContent = `${planName(planId, school)}. One large, black-and-white page for each class.${brokenRules(view).length ? " Do not print yet: this timetable still has clashes or broken rules. See What changes." : ""}`;
    move.hidden = planId === "shadebell";
    said.textContent = "";
  }
  return (next) => { view = next; render(); };
}
