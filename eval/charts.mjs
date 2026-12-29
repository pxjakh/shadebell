// Two static SVG charts, built from results.json. Text is real text, so they need no image tools.
const INK = "#191919", SOFT = "#666666", GRID = "#e7e7e7", AXIS = "#c2c2c2", BLUE = "#257de0", GRAY = "#8c8c8c", SURFACE = "#ffffff";
const FONT = "system-ui, -apple-system, 'Segoe UI', 'Noto Sans', 'DejaVu Sans', sans-serif";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const n0 = (x) => Math.round(x).toLocaleString("en-GB");
const text = (x, y, s, { size = 14, fill = INK, anchor = "start", weight = 400 } = {}) =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" stroke="${SURFACE}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${esc(s)}</text>`;
const line = (x1, y1, x2, y2, stroke, width = 1, extra = "") =>
  `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${width}" ${extra}/>`;
const dot = (x, y, r, fill) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${fill}" stroke="${SURFACE}" stroke-width="2"/>`;
const svg = (w, h, title, desc, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t d" font-family="${FONT}">\n<title id="t">${esc(title)}</title>\n<desc id="d">${esc(desc)}</desc>\n<rect width="${w}" height="${h}" fill="${SURFACE}"/>\n${body.join("\n")}\n</svg>\n`;

const LABEL = { normal: "Normal timetable", earlier: "Start earlier, 06:45", short: "Short day, 08:00–11:30", shadebell: "ShadeBell" };

function heatVsLessons(r) {
  const s = r.sample.find((x) => x.schoolId === "city" && x.cut);
  const t = s.heatDays, d30 = s.days.find((d) => d.date === "2024-04-30").plans;
  const avg = Object.fromEntries(Object.keys(LABEL).map((id) => [id, { hot: t[id].hot / t[id].days, kept: t[id].keptPct }]));
  const worst = Object.fromEntries(Object.keys(LABEL).map((id) => [id, { hot: d30[id].hot, kept: (100 * d30[id].held) / d30[id].sched }]));
  const W = 1000, HGT = 560, top = 150, bottom = 470, max = 1500;
  const panels = [
    { x: 80, title: `Average of ${t.normal.days} heat days`, data: avg },
    { x: 560, title: "Hottest-feeling day, 30 April 2024", data: worst },
  ];
  const pw = 380, y = (v) => bottom - ((bottom - top) * v) / max;
  const body = [
    text(40, 42, "ShadeBell keeps every lesson and cuts hot hours, but far less on the worst day", { size: 21, weight: 600 }),
    text(40, 68, "Hot student-hours a day (children × hours in lessons that feel like 39.4 °C or more) against lesson hours kept", { fill: SOFT }),
    text(40, 88, "Down and to the right is better.", { fill: SOFT }),
  ];
  for (const p of panels) {
    const x = (v) => p.x + (pw * (v - 40)) / 65;
    body.push(text(p.x, 124, p.title, { size: 16, weight: 600 }));
    for (let v = 0; v <= max; v += 500) {
      body.push(line(p.x, y(v), p.x + pw, y(v), v ? GRID : AXIS));
      body.push(text(p.x - 8, y(v) + 4, v.toLocaleString("en-GB"), { size: 12, fill: SOFT, anchor: "end" }));
    }
    for (const v of [40, 60, 80, 100]) body.push(text(x(v), bottom + 20, `${v}%`, { size: 12, fill: SOFT, anchor: "middle" }));
    body.push(text(p.x + pw / 2, bottom + 42, "Lesson hours kept", { size: 13, fill: SOFT, anchor: "middle" }));
    for (const id of Object.keys(LABEL)) {
      const q = p.data[id], me = id === "shadebell", cx = x(q.kept), cy = y(q.hot);
      body.push(dot(cx, cy, me ? 9 : 7, me ? BLUE : GRAY));
      const left = id !== "short";
      body.push(text(cx + (left ? -15 : 15), cy + 5, `${LABEL[id]}: ${n0(q.hot)}`, { size: me ? 15 : 14, anchor: left ? "end" : "start", weight: me ? 600 : 400 }));
    }
  }
  body.push(text(40, HGT - 18, "Simulated: made-up city school (8 classes), real Dhaka weather (NOAA, April–May 2024), power cut 12:00–14:00. Not measured in a real school.", { size: 12, fill: SOFT }));
  const say = (q) => Object.keys(LABEL).map((id) => `${LABEL[id]} ${n0(q[id].hot)} hot student-hours, ${Math.round(q[id].kept)}% of lesson hours kept`).join("; ");
  return svg(W, HGT, "Hot student-hours against lesson hours kept, four plans", `Average heat day: ${say(avg)}. 30 April: ${say(worst)}. Simulated.`, body);
}

function wrongModel(r) {
  const s = r.sample.find((x) => x.schoolId === "city" && x.cut);
  const d30 = s.days.find((d) => d.date === "2024-04-30").plans;
  const cut = (t, k) => (100 * (t.normal[k] - t.shadebell[k])) / t.normal[k];
  const names = { params: ["Every model value wrong"], "params+1": ["…and each room off", "by about 1 °C"], "params+2": ["…and each room off", "by about 2 °C"] };
  const W = 1000, HGT = 640, left = 220, pw = 335, gap = 50, rowH = 46;
  const groups = [
    { title: `All ${s.heatDays.normal.days} heat days`, key: "heatDays", right: s.heatDays, y: 160 },
    { title: "Worst day, 30 April 2024", key: "2024-04-30", right: d30, y: 380 },
  ];
  const cols = [{ key: "hot", title: "Hot student-hours" }, { key: "deg", title: "Degree-hours (also counts how hot)" }];
  const body = [
    text(40, 42, "If the model is wrong, less of the gain in hot hours survives; degree-hours hold up better", { size: 21, weight: 600 }),
    text(40, 68, "How much lower ShadeBell is than the normal timetable. Dot: middle result. Line: 5th to 95th percentile of random “true” worlds.", { fill: SOFT }),
    text(40, 88, "ShadeBell always plans with the shipped model. Left of 0% means worse than normal.", { fill: SOFT }),
  ];
  const lo = -20, hi = 100, base = 556;
  cols.forEach((c, i) => {
    const x0 = left + i * (pw + gap), x = (v) => x0 + (pw * (v - lo)) / (hi - lo);
    body.push(text(x(0), 124, c.title, { size: 15, weight: 600 }));
    for (const v of [0, 25, 50, 75, 100]) {
      body.push(line(x(v), 140, x(v), base, v ? GRID : AXIS));
      body.push(text(x(v), base + 18, `${v}%`, { size: 12, fill: SOFT, anchor: "middle" }));
    }
    for (const g of groups) {
      const y0 = g.y + 16;
      const rv = cut(g.right, c.key);
      body.push(dot(x(rv), y0, 7, BLUE), text(x(rv), y0 - 12, `${Math.round(rv)}%`, { size: 13, anchor: "middle", weight: 600 }));
      Object.keys(names).forEach((level, k) => {
        const q = r.worlds.sample.find((w) => w.schoolId === "city" && w.level === level)[g.key][c.key].cutPct.normal;
        const y = y0 + rowH * (k + 1) - 4;
        body.push(line(x(q.p5), y, x(q.p95), y, BLUE, 2, 'stroke-linecap="round"'), dot(x(q.median), y, 7, BLUE));
        body.push(text(x(q.median), y - 12, `${Math.round(q.median)}%`, { size: 13, anchor: "middle" }));
      });
    }
  });
  for (const g of groups) {
    const y0 = g.y + 16;
    body.push(text(40, g.y - 10, g.title, { size: 15, weight: 600 }));
    body.push(text(40, y0 + 5, "Model exactly right", { size: 13 }));
    Object.values(names).forEach((ls, k) => ls.forEach((l, n) => body.push(text(40, y0 + rowH * (k + 1) - 4 + 5 + (n - (ls.length - 1) / 2) * 16, l, { size: 13 }))));
  }
  body.push(text(40, HGT - 18, `Simulated: made-up city school, real Dhaka weather, power cut 12:00–14:00, ${r.worlds.draws} random worlds per row. Not measured in a real school.`, { size: 12, fill: SOFT }));
  const c = r.worlds.sample.find((w) => w.schoolId === "city" && w.level === "params+1");
  return svg(W, HGT, "How much of ShadeBell's gain survives a wrong model",
    `City school, all heat days: ${Math.round(cut(s.heatDays, "hot"))}% fewer hot student-hours than normal if the model is right, median ${Math.round(c.heatDays.hot.cutPct.normal.median)}% when every value is wrong and rooms are off by about 1 °C. Degree-hours: ${Math.round(cut(s.heatDays, "deg"))}% and ${Math.round(c.heatDays.deg.cutPct.normal.median)}%. Simulated.`, body);
}

export function charts(r) {
  return { "heat-vs-lessons.svg": heatVsLessons(r), "wrong-model.svg": wrongModel(r) };
}
