// Heat and lesson hours for every plan, always side by side.
import { h, replace, whole, hours, calm } from "./dom.js";
import { PLAN_IDS, planName } from "./plans.js";

const METRICS = [
  { key: "hot", id: "metric-hot", title: "Student-hours in too-hot lessons", good: "lower is better", of: (s) => s.hotStudentHours, text: whole },
  { key: "kept", id: "metric-kept", title: "Lesson hours kept", good: "higher is better", of: (s) => s.lessonHoursHeld, text: hours },
  { key: "load", id: "metric-load", title: "Heat load above the limit", good: "student-hours × degrees over", of: (s) => s.degreeHours, text: whole },
];

export function createImpact(root) {
  const parts = METRICS.map((m) => {
    const big = h("strong", { "data-testid": m.id });
    const unit = h("span", { class: "i-unit" });
    const rows = PLAN_IDS.map((id) => {
      const bar = h("i", { class: "at-once" }), value = h("b"), name = h("span", { class: "i-name" });
      return { id, bar, value, name, node: h("li", {}, name, value, h("span", { class: "i-track", "aria-hidden": "true" }, bar)) };
    });
    return { m, big, unit, rows, node: h("section", { class: "metric" }, h("h2", {}, m.title), h("p", { class: "i-big" }, big, unit), h("ul", { class: "i-rows" }, rows.map((r) => r.node))) };
  });
  replace(root, parts.map((p) => p.node));

  let ticket = 0;
  return function show({ school, planId, day }) {
    ticket++;
    const known = PLAN_IDS.filter((id) => day.ready(id));
    for (const { m, big, unit, rows } of parts) {
      const values = new Map(known.map((id) => [id, m.of(day.get(id).score)]));
      const total = day.get(planId).score.lessonHoursScheduled;
      const top = m.key === "kept" ? total : Math.max(1, ...values.values());
      countTo(big, values.get(planId), m.text, ticket);
      unit.textContent = m.key === "kept" ? ` of ${hours(total)} hours` : ` ${m.good}`;
      for (const r of rows) {
        const v = values.get(r.id);
        r.name.textContent = planName(r.id, school);
        r.node.classList.toggle("shown", r.id === planId);
        r.node.setAttribute("aria-current", String(r.id === planId));
        if (v === undefined) { r.value.textContent = ""; r.bar.style.width = "0"; r.bar.className = "at-once"; delete r.bar.dataset.known; continue; }
        if (r.bar.className && r.bar.dataset.known) r.bar.className = "";
        r.bar.dataset.known = "yes";
        r.value.textContent = m.text(v);
        r.bar.style.width = `${(100 * v) / top}%`;
      }
    }
  };

  function countTo(node, target, text, mine) {
    const from = Number(node.dataset.value ?? target);
    node.dataset.value = target;
    if (calm() || from === target) { node.textContent = text(target); return; }
    const began = performance.now(), ms = 900;
    const tick = () => {
      if (mine !== ticket) return;
      const t = Math.min(1, (performance.now() - began) / ms);
      const eased = 1 - (1 - t) ** 3;
      node.textContent = text(t === 1 ? target : from + (target - from) * eased);
      if (t < 1) requestAnimationFrame(tick);
    };
    tick();
    setTimeout(() => { if (mine === ticket) node.textContent = text(target); }, ms + 50);
  }
}
