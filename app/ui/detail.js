// Why one lesson feels as hot as it does.
import { h, replace, clock, deg, deg1, signed, heatStep } from "./dom.js";
import { feelsLike } from "../engine/roomModel.js";

const PARTS = [
  ["buildingC", "Building", (room) => (room.kind === "outdoor" ? "sun through the shade" : "roof, walls and stored heat")],
  ["peopleC", "People", (room, cls) => (room.kind === "outdoor" ? "body heat blows away" : `${cls.size} in a room for ${room.capacity}`)],
  ["fanC", "Fan", (room, cls, now) => (now.fanOn ? (now.airC >= 38 ? "too hot for a fan to help" : "running") : room.fans ? "no electricity" : "none here")],
  ["activityC", "Activity", (room, cls, now, lesson) => (lesson.active ? "physical exercise" : "sitting")],
  ["calibrationC", "Your thermometer", (room) => (room.calibrationC ? "correction for this room" : "no reading entered")],
];

export function showDetail(root, view, entry, onClose) {
  const { school, weather, power } = view;
  const lesson = school.lessons.find((l) => l.id === entry.lessonId);
  const cls = school.classes.find((c) => c.id === lesson.classId);
  const teacher = school.teachers.find((t) => t.id === lesson.teacherId);
  const roomOf = (id) => school.rooms.find((r) => r.id === id);
  const { periodMin, hotLimitC } = school.settings;
  const at = entry.after ?? entry.before;
  const room = roomOf(at.roomId);
  const now = feelsLike(room, cls.size, at.start, periodMin, weather, power, { active: lesson.active });
  const reach = Math.max(3, ...PARTS.map(([k]) => Math.abs(now.parts[k])));
  const place = (p, label) => h("div", { class: `d-place ${heatStep(p.feelsC, school.settings)}` },
    h("span", {}, label), h("b", {}, deg(p.feelsC)), h("span", {}, clock(p.start)), h("span", {}, roomOf(p.roomId).name));

  replace(root,
    h("div", { class: "d-top" }, h("h2", {}, `${cls.name} ${lesson.subject}`), h("button", { type: "button", class: "d-close", onclick: onClose, "aria-label": "Close lesson details" }, "Close")),
    h("p", { class: "d-who" }, `${teacher.name}, ${cls.size} students${lesson.fixed ? ", fixed time" : ""}${lesson.needsPower ? ", needs electricity" : ""}`),
    h("div", { class: "d-places" }, entry.moved ? [place(entry.before, "Normally"), place(entry.after, "In this plan")] : place(at, entry.held ? "Normal place" : "Not held")),
    h("p", { class: "d-why" }, entry.reason),
    h("h3", {}, "What makes it feel this way"),
    h("dl", { class: "d-parts" },
      h("div", { class: "d-base" }, h("dt", {}, "Outdoor air"), h("dd", {}, deg1(now.parts.outdoorC))),
      PARTS.map(([key, name, note]) => {
        const c = now.parts[key], size = `${(50 * Math.abs(c)) / reach}%`;
        return h("div", {}, h("dt", {}, name, h("span", {}, note(room, cls, now, lesson))),
          h("dd", {}, h("i", { class: c < 0 ? "less" : "more", style: { width: size }, "aria-hidden": "true" }), h("b", {}, signed(c))));
      }),
      h("div", { class: "d-sum" }, h("dt", {}, "Feels like, estimated"), h("dd", {}, deg1(now.feelsC)))),
    h("p", { class: "d-note" }, `${now.feelsC >= hotLimitC ? `${(now.feelsC - hotLimitC).toFixed(1)} °C over` : `${(hotLimitC - now.feelsC).toFixed(1)} °C under`} the ${hotLimitC} °C limit. Air ${deg1(now.airC)}, humidity ${Math.round(now.rh)}%.`));
}
