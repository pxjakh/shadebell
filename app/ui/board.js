// The timetable board. Each lesson keeps its own element, so a new plan makes it glide to its new place.
import { h, clock, deg, deg1, heatStep, shortClass, replace, calm } from "./dom.js";
import { feelsLike } from "../engine/roomModel.js";
import { slotGrid } from "../engine/planner.js";

const GLIDE_MS = 950;
const STAGGER_MS = 45;
const SHORT_TYPE = { "metal-roof": "Metal roof", "concrete-top-floor": "Top floor", "concrete-ground-floor": "Ground floor", "thatch-or-insulated": "Insulated roof", "outdoor-shade": "Outdoors, shade" };
const OUTSIDE = { id: "outside", type: "outdoor-shade", kind: "outdoor", vent: "high", shade: 1, capacity: 1, fans: false, power: false, calibrationC: 0 };

export const outsideFeels = (weather, start, dur) => feelsLike(OUTSIDE, 0, start, dur, weather, null).feelsC;

export function createBoard(root, { onSelect }) {
  const blocks = new Map(); // lessonId -> button
  let places = new Map(); // lessonId -> { col, row, part, parts }
  let shapeKey = "";
  let last = null;
  let selected = null;

  const head = h("div", { class: "b-head", "aria-hidden": "true" });
  const rowsBox = h("div", { class: "b-rows", "aria-hidden": "true" });
  const cut = h("div", { class: "b-cut", "aria-hidden": "true" }, h("span", {}, "Power cut"));
  const ghost = h("div", { class: "b-ghost", "aria-hidden": "true" }, h("span", {}, "was here"));
  const layer = h("div", { class: "b-layer", role: "group", "aria-label": "Lessons. Use the arrow keys to move between lessons and Enter to see why a lesson is hot." });
  const canvas = h("div", { class: "b-canvas" }, head, rowsBox, cut, ghost, layer);
  const scroller = h("div", { class: "b-scroll" }, canvas);
  root.append(scroller);

  layer.addEventListener("click", (e) => {
    const block = e.target.closest(".lesson");
    if (block) { rove(block); onSelect(block.dataset.id); }
  });
  layer.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const from = e.target.closest(".lesson");
    if (!step || !from) return;
    e.preventDefault();
    const a = places.get(from.dataset.id);
    let best = null, bestCost = Infinity;
    for (const [id, p] of places) {
      const dx = p.col - a.col, dy = p.row + p.part / p.parts - a.row - a.part / a.parts;
      const ahead = step[0] ? dx * step[0] : dy * step[1];
      if (id === from.dataset.id || ahead <= 0.01) continue;
      const cost = ahead + 6 * Math.abs(step[0] ? dy : dx);
      if (cost < bestCost) { bestCost = cost; best = id; }
    }
    if (best) { const block = blocks.get(best); rove(block); block.focus(); }
  });
  const rove = (block) => {
    for (const b of blocks.values()) b.tabIndex = -1;
    block.tabIndex = 0;
  };

  function layout(view) {
    const { school, shown, rowMode } = view;
    const { periodMin, earliestStart } = school.settings;
    const slots = slotGrid(school);
    let first = earliestStart, end = slots.at(-1) + periodMin;
    for (const a of shown.plan.assignments) {
      while (a.start < first) first -= periodMin;
      while (a.start + periodMin > end) end += periodMin;
    }
    const columns = [];
    for (let t = first; t + periodMin <= end; t += periodMin) columns.push(t);
    const rows = rowMode === "rooms"
      ? school.rooms.map((r) => ({ id: r.id, name: r.name, sub: SHORT_TYPE[r.type], tone: r.type }))
      : school.classes.map((c) => ({ id: c.id, name: c.name, sub: `${c.size} students`, tone: "class" }));
    return { columns, rows, first, periodMin };
  }

  function drawFrame(view, { columns, rows, first, periodMin }) {
    const { school, weather, power } = view;
    canvas.style.setProperty("--n", columns.length);
    canvas.style.setProperty("--m", rows.length);
    replace(head,
      h("div", { class: "b-corner" }, h("span", {}, "Outside"), h("span", {}, "feels like")),
      columns.map((t) => {
        const c = outsideFeels(weather, t, periodMin);
        return h("div", { class: "b-time" }, h("b", {}, clock(t)), h("span", { class: `chip ${heatStep(c, school.settings)}` }, deg(c)));
      }));
    replace(rowsBox, rows.map((r) => h("div", { class: "b-row", data: { tone: r.tone } }, h("div", { class: "b-name" }, h("b", {}, r.name), h("span", {}, r.sub)))));
    const from = (power.start - first) / periodMin, to = (power.end - first) / periodMin;
    cut.hidden = !power.outage || to <= 0 || from >= columns.length;
    cut.style.setProperty("--a", Math.max(0, from));
    cut.style.setProperty("--b", Math.min(columns.length, to));
  }

  /** Lessons that share a room (or class) and time are drawn side by side, never hidden. */
  function place(view, { rows, first, periodMin }) {
    const { school, shown, rowMode } = view;
    const rowOf = new Map(rows.map((r, i) => [r.id, i]));
    const classOf = new Map(school.lessons.map((l) => [l.id, l.classId]));
    const next = new Map();
    const perRow = new Map();
    for (const c of shown.score.cells) {
      const row = rowOf.get(rowMode === "rooms" ? c.roomId : classOf.get(c.lessonId)) ?? 0;
      const p = { col: (c.start - first) / periodMin, row, part: 0, parts: 1, held: c.held, cell: c };
      next.set(c.lessonId, p);
      if (!perRow.has(row)) perRow.set(row, []);
      perRow.get(row).push(p);
    }
    for (const list of perRow.values()) {
      list.sort((a, b) => a.col - b.col || b.held - a.held);
      for (let i = 0; i < list.length;) {
        let j = i + 1, reach = list[i].col + 1;
        while (j < list.length && list[j].col < reach - 0.01) reach = Math.max(reach, list[j++].col + 1);
        for (let k = i; k < j; k++) { list[k].part = k - i; list[k].parts = j - i; }
        i = j;
      }
    }
    return next;
  }

  const setPlace = (node, p) => {
    node.style.setProperty("--c", p.col);
    node.style.setProperty("--r", p.row);
    node.style.setProperty("--p", p.part);
    node.style.setProperty("--q", p.parts);
  };

  /** Draws a view. Resolves when the lessons have stopped moving. */
  function show(view, { animate = true } = {}) {
    const { school, shown, rowMode } = view;
    const shape = layout(view);
    const key = JSON.stringify([shape.columns, shape.rows]);
    // A different set of rows is a different picture, so gliding between them would mean nothing.
    const glide = animate && !calm() && key === shapeKey && last?.school.lessons.length === school.lessons.length;
    shapeKey = key;
    drawFrame(view, shape);

    const rooms = new Map(school.rooms.map((r) => [r.id, r]));
    const classes = new Map(school.classes.map((c) => [c.id, c]));
    const next = place(view, shape);
    const seen = new Set();
    let longest = 0;
    canvas.classList.toggle("still", !glide);
    canvas.classList.toggle("by-class", rowMode === "classes");

    for (const lesson of school.lessons) {
      const p = next.get(lesson.id), { cell } = p;
      let block = blocks.get(lesson.id);
      if (!block) {
        block = h("button", { type: "button", class: "lesson", tabindex: "-1", "data-testid": `lesson-${lesson.id}`, data: { id: lesson.id } });
        blocks.set(lesson.id, block);
      }
      seen.add(lesson.id);
      const old = places.get(lesson.id);
      const moving = glide && old && (old.col !== p.col || old.row !== p.row);
      const delay = moving ? Math.round(Math.min(old.col, p.col) * STAGGER_MS + p.row * 12) : 0;
      if (moving) longest = Math.max(longest, delay + GLIDE_MS);
      const cls = classes.get(lesson.classId), room = rooms.get(cell.roomId);
      const step = heatStep(cell.feelsC, school.settings);
      block.className = `lesson ${cell.held ? step : "lost"}${cell.hot ? " hot" : ""}${moving ? " moving" : ""}${lesson.id === selected ? " chosen" : ""}`;
      block.style.setProperty("--d", `${delay}ms`);
      setPlace(block, p);
      const mark = cell.held ? deg(cell.feelsC) : "off", hoursText = `${clock(cell.start)} to ${clock(cell.start + shape.periodMin)}`;
      const main = rowMode === "rooms" ? shortClass(cls.name) : lesson.subject;
      const sub = rowMode === "rooms" ? lesson.subject : room.name;
      replace(block,
        h("b", { class: "l-main" }, main), " ",
        h("span", { class: "l-deg" }, mark), " ",
        h("span", { class: "l-sub" }, sub));
      // The name starts with the words on the block, in the same order, so that voice control can find it.
      block.setAttribute("aria-label", `${cls.name}, ${(rowMode === "rooms" ? [mark, lesson.subject, hoursText, room.name] : [lesson.subject, mark, room.name, hoursText]).join(", ")}. ${
        cell.held ? `Estimated to feel like ${deg1(cell.feelsC)}, ${cell.hot ? "at or above" : "below"} the limit.` : "Not held in this plan."}`);
      block.setAttribute("aria-expanded", String(lesson.id === selected));
      block.title = `${cls.name} ${lesson.subject}, ${room.name}, ${clock(cell.start)}`;
    }
    for (const [id, block] of blocks) if (!seen.has(id)) { block.remove(); blocks.delete(id); }
    places = next;
    last = view;

    // Reading order follows the class and the clock. Elements are only re-ordered when the school changes.
    const rank = new Map(school.classes.map((c, i) => [c.id, i]));
    const order = [...school.lessons].sort((a, b) => rank.get(a.classId) - rank.get(b.classId) || a.start - b.start);
    order.forEach((l, i) => { const b = blocks.get(l.id); if (layer.children[i] !== b) layer.insertBefore(b, layer.children[i] ?? null); });
    if (![...blocks.values()].some((b) => b.tabIndex === 0) && order.length) blocks.get(order[0].id).tabIndex = 0;
    drawGhost();
    if (!animate || calm()) return Promise.resolve();
    return new Promise((resolve) => setTimeout(() => {
      for (const b of blocks.values()) b.classList.remove("moving");
      resolve();
    }, Math.max(longest, 900) + 60));
  }

  function drawGhost() {
    const lesson = selected && last?.school.lessons.find((l) => l.id === selected);
    const now = lesson && places.get(selected);
    ghost.hidden = true;
    if (!lesson || !now) return;
    const { rows, first, periodMin } = layout(last);
    const row = rows.findIndex((r) => r.id === (last.rowMode === "rooms" ? lesson.roomId : lesson.classId));
    const col = (lesson.start - first) / periodMin;
    if (row < 0 || (row === now.row && col === now.col)) return;
    setPlace(ghost, { col, row, part: 0, parts: 1 });
    ghost.hidden = false;
  }

  function select(id) {
    selected = id;
    for (const [key, b] of blocks) {
      b.classList.toggle("chosen", key === id);
      b.setAttribute("aria-expanded", String(key === id));
    }
    drawGhost();
  }

  /** On a narrow screen, start at the first lesson instead of the empty early morning. */
  function scrollToStart(minute) {
    if (scroller.scrollWidth <= scroller.clientWidth || !last) return;
    const { first, periodMin, columns } = layout(last);
    const lane = layer.clientWidth / columns.length;
    scroller.scrollLeft = Math.max(0, ((minute - first) / periodMin) * lane);
  }

  return { show, select, scrollToStart, focus: (id) => blocks.get(id)?.focus() };
}

/** The same timetable as a plain table, for screen readers and anyone who prefers one. */
export function boardTable(view) {
  const { school, shown } = view;
  const rooms = new Map(school.rooms.map((r) => [r.id, r]));
  const cells = new Map(shown.score.cells.map((c) => [c.lessonId, c]));
  const starts = [...new Set(shown.score.cells.map((c) => c.start))].sort((a, b) => a - b);
  return h("table", { class: "plain" },
    h("caption", {}, `${shown.plan.label}: room and estimated feels-like temperature for each lesson`),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Class"), starts.map((t) => h("th", { scope: "col" }, clock(t))))),
    h("tbody", {}, school.classes.map((c) => h("tr", {}, h("th", { scope: "row" }, c.name), starts.map((t) => h("td", {},
      school.lessons.filter((l) => l.classId === c.id && cells.get(l.id).start === t).map((l) => {
        const cell = cells.get(l.id);
        return h("div", {}, `${l.subject}, ${rooms.get(cell.roomId).name}, ${cell.held ? `${deg1(cell.feelsC)}${cell.hot ? ", too hot" : ""}` : "not held"}`);
      })))))));
}
