// What moves and why, lessons still too hot, and lessons that cannot be held.
import { h, replace, clock, deg, heatStep, count } from "./dom.js";
import { planName } from "./plans.js";
import { checkPlan } from "../engine/planner.js";

/** Rules the ShadeBell plan still breaks. Only possible when the timetable typed in was already broken. */
export const brokenRules = ({ school, planId, shown, power }) => (planId === "shadebell" ? checkPlan(school, shown.plan, power).violations : []);

export function showChanges(root, view, entries, { onMove, onPick }) {
  const { school, planId, shown } = view;
  const lessonOf = new Map(school.lessons.map((l) => [l.id, l]));
  const roomOf = new Map(school.rooms.map((r) => [r.id, r]));
  const classOf = new Map(school.classes.map((c) => [c.id, c]));
  const hotIds = new Set(shown.score.cells.filter((c) => c.hot).map((c) => c.lessonId));
  const moved = entries.filter((e) => e.moved);
  const lost = entries.filter((e) => !e.held);
  const hot = entries.filter((e) => hotIds.has(e.lessonId)).sort((a, b) => b.after.feelsC - a.after.feelsC);
  const open = new Set([...root.querySelectorAll("details[open]")].map((d) => d.dataset.key));
  const title = (e) => { const l = lessonOf.get(e.lessonId); return `${classOf.get(l.classId).name} ${l.subject}`; };

  const stop = (p) => h("span", { class: "stop" }, h("b", { class: `chip ${heatStep(p.feelsC, school.settings)}` }, deg(p.feelsC)), h("span", {}, `${clock(p.start)}, ${roomOf.get(p.roomId).name}`));
  const move = (e) => h("li", { class: "move" },
    h("h3", {}, lessonOf.get(e.lessonId).subject),
    h("p", { class: "path" }, stop(e.before), h("span", { class: "to" }, "to"), stop(e.after)),
    h("p", { class: "reason" }, e.reason));

  const groups = school.classes.map((c) => ({ c, list: moved.filter((e) => lessonOf.get(e.lessonId).classId === c.id).sort((a, b) => a.after.start - b.after.start) })).filter((g) => g.list.length);
  const normalHot = new Map(school.classes.map((c) => [c.id, entries.filter((e) => lessonOf.get(e.lessonId).classId === c.id && e.before.feelsC >= school.settings.hotLimitC).length]));
  const nowHot = (id) => entries.filter((e) => lessonOf.get(e.lessonId).classId === id && hotIds.has(e.lessonId)).length;
  const firstOpen = open.size ? null : groups[0]?.c.id;

  const list = h("div", { class: "moves", "data-testid": "moves-list" },
    moved.length
      ? groups.map(({ c, list: items }) => h("details", { data: { key: c.id }, open: open.has(c.id) || firstOpen === c.id },
        h("summary", {}, h("b", {}, c.name), h("span", {}, count(items.length, "move")), h("span", { class: "sum-hot" }, `too hot: ${normalHot.get(c.id)} before, ${nowHot(c.id)} now`)),
        h("ul", {}, items.map(move))))
      : h("div", { class: "nothing" },
        h("p", {}, planId === "normal" ? "You are looking at the normal timetable, so nothing has moved." : hotIds.size || lost.length ? "This plan moves no lessons. No better place was found within the rules." : "This plan moves no lessons. In the normal timetable no lesson is above the limit and none is lost."),
        planId === "normal" && (hotIds.size > 0 || lost.length > 0) && h("button", { type: "button", class: "primary", onclick: onMove }, "Move lessons")));

  const lostText = lost.length === 0 ? null : h("div", { class: "aside-block" },
    h("h3", {}, `${count(lost.length, "lesson")} not held`),
    planId === "short"
      ? h("p", {}, `The short day ends before these lessons can finish${view.power.outage ? ", or the power cut stops them" : ""}. They would need to be made up later.`)
      : null,
    h("ul", { class: "facts" }, lost.slice(0, planId === "short" ? 6 : 30).map((e) => h("li", {}, h("b", {}, title(e)), planId === "short" ? ` at ${clock(e.before.start)}` : ` at ${clock(e.before.start)}. ${e.reason}`))),
    planId === "short" && lost.length > 6 && h("p", {}, `And ${lost.length - 6} more.`));

  const broken = brokenRules(view);
  const clashText = broken.length === 0 ? null : h("div", { class: "aside-block" },
    h("h3", {}, `${count(broken.length, "problem")} left in this timetable`),
    h("p", {}, "Your normal timetable has clashes or breaks a rule, and ShadeBell could not mend all of it. Fix these before you use the plan."),
    h("ul", { class: "facts" }, broken.slice(0, 8).map((v) => h("li", {}, v.message))),
    broken.length > 8 && h("p", {}, `And ${broken.length - 8} more.`));

  replace(root,
    h("div", { class: "head" },
      h("h2", {}, moved.length ? `${count(moved.length, "lesson")} ${moved.length === 1 ? "moves" : "move"}. Here is why.` : "Nothing has moved."),
      h("p", {}, `Shown: ${planName(planId, school)}. Reasons come from the heat estimate and from what would clash if the lesson stayed.`)),
    h("div", { class: "two" }, list,
      h("div", { class: "aside" }, clashText, lostText,
        h("div", { class: "aside-block" },
          h("h3", {}, hot.length ? `${count(hot.length, "lesson")} still too hot` : "No lesson is above the limit"),
          h("p", {}, hot.length
            ? "A lesson can be cooler and still not safe. For these, plan water, rest and lighter work, swap exercise for something quiet, and follow official advice on closing."
            : "Below the limit does not mean safe for every child. Keep water and rest breaks, and check a thermometer."),
          hot.length > 0 && h("ul", { class: "hotlist" }, hot.map((e) => h("li", {}, h("button", { type: "button", onclick: () => onPick(e.lessonId) },
            h("b", { class: `chip ${heatStep(e.after.feelsC, school.settings)}` }, deg(e.after.feelsC)), h("span", {}, title(e)), h("span", { class: "when" }, `${clock(e.after.start)}, ${roomOf.get(e.after.roomId).name}`)))))))));
}
