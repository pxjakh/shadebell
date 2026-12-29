// Choosing a day: observed Dhaka days, or a forecast typed in from the radio.
import { h, svg, replace, clock, deg, longDate, byId, keepFocus } from "./dom.js";
import { weatherFromHighLow } from "../engine/weather.js";
import { validateWeather } from "../engine/validate.js";
import { heatIndexC, rhFromDew } from "../engine/heat.js";
import { ALL_DAYS, WEATHERS } from "../data/index.js";

// The Mild day button uses 6 May, so the list must not give that name to another day.
const DAY_NAMES = { "dhaka-2024-05-06": "Mild, cloudy day", "dhaka-2024-05-09": "Warm day" };
const DHAKA = { latDeg: 23.8, lonDeg: 90.4, utcOffsetH: 6 };

export function createWeather(root, { onWeather, onForecast }) {
  let view = null;
  const choices = h("div", { class: "days", role: "group", "aria-label": "Observed days" });
  const all = h("select", { id: "all-days", onchange: () => { const d = ALL_DAYS.find((x) => x.id === all.value); if (d) onWeather(d); } },
    h("option", { value: "" }, "Choose a date"), ALL_DAYS.map((d) => h("option", { value: d.id }, `${longDate(d.date)}, high ${Math.round(Math.max(...d.hourly.map((x) => x.tempC)))} °C`)));

  const input = (id, label, value, props) => h("label", { for: id }, label, h("input", { id, name: id, value, inputmode: "decimal", autocomplete: "off", "aria-describedby": "fc-error", ...props }));
  const error = h("p", { class: "error", id: "fc-error", role: "alert" });
  const form = h("form", { class: "forecast", novalidate: true, onsubmit: submit },
    h("h3", {}, "Tomorrow, from the radio"),
    h("div", { class: "fields" },
      input("fc-high", "High, °C", "39"), input("fc-low", "Low, °C", "28"), input("fc-hum", "Humidity, %", "60"),
      h("label", { for: "fc-date" }, "Date", h("input", { id: "fc-date", type: "date" }))),
    error,
    h("p", { class: "hint" }, "If the radio gives a morning and an evening humidity, enter the number halfway between. The hours in between are estimated, with a clear sky."),
    h("details", {}, h("summary", {}, "Not in Dhaka? Set the place"),
      h("div", { class: "fields" }, input("fc-lat", "Latitude", String(DHAKA.latDeg)), input("fc-lon", "Longitude", String(DHAKA.lonDeg)), input("fc-utc", "Hours ahead of UTC", String(DHAKA.utcOffsetH)))),
    h("button", { type: "submit", class: "primary" }, "Plan for this forecast"));

  const chart = h("div", { class: "chart" });
  const readout = h("p", { class: "readout", "aria-hidden": "true" });
  const title = h("h3", {});
  replace(root,
    h("div", { class: "weather-grid" },
      h("div", {}, h("h2", {}, "Which day are you planning for?"),
        h("p", {}, "Real hourly readings from Dhaka airport, April and May 2024."), choices,
        h("label", { class: "inline", for: "all-days" }, "Any other recorded day", all)),
      form),
    h("div", { class: "curve" }, title, chart, readout));

  // Tomorrow, by the clock on this device.
  const soon = new Date();
  soon.setDate(soon.getDate() + 1);
  const iso = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
  form.querySelector("#fc-date").value = iso;

  function submit(event) {
    event.preventDefault();
    const text = (id) => byId(id).value.trim().replace(",", ".");
    const num = (id) => (text(id) === "" ? NaN : Number(text(id)));
    try {
      const weather = weatherFromHighLow({ highC: num("fc-high"), lowC: num("fc-low"), humidityPct: num("fc-hum"), date: byId("fc-date").value, latDeg: num("fc-lat"), lonDeg: num("fc-lon"), utcOffsetH: num("fc-utc") });
      error.textContent = "";
      onForecast(weather);
    } catch (err) {
      error.textContent = err.message;
    }
  }

  const feelsAt = (x) => heatIndexC(x.tempC, rhFromDew(x.tempC, Math.min(x.tempC, x.dewC)));

  function draw() {
    if (!view) return;
    const { weather, school } = view;
    const W = Math.max(280, chart.clientWidth), H = 250, pad = { l: 40, r: W < 560 ? 12 : 120, t: 16, b: 30 };
    const feels = weather.hourly.map(feelsAt), air = weather.hourly.map((x) => x.tempC);
    const limit = school.settings.hotLimitC;
    const lo = Math.floor((Math.min(...air, ...feels) - 1) / 5) * 5, hi = Math.ceil((Math.max(...feels, limit) + 1) / 5) * 5;
    const x = (hour) => pad.l + ((W - pad.l - pad.r) * hour) / 23;
    const y = (c) => pad.t + ((H - pad.t - pad.b) * (hi - c)) / (hi - lo);
    const line = (v) => v.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(c).toFixed(1)}`).join("");
    const text = (px, py, s, cls, anchor = "start") => svg("text", { x: px, y: py, class: cls, "text-anchor": anchor }, s);
    const ticks = []; for (let t = lo; t <= hi; t += W < 560 ? 10 : 5) ticks.push(t);
    const from = x(school.settings.earliestStart / 60), to = x(Math.min(23, school.settings.latestEnd / 60));
    const cross = svg("g", { visibility: "hidden" }, svg("line", { class: "cross", y1: pad.t, y2: H - pad.b }), svg("circle", { r: 5, class: "dot-feels" }), svg("circle", { r: 5, class: "dot-air" }));
    // When the two lines end close together, their names are pushed apart.
    let fy = y(feels[23]) + 5, ay = y(air[23]) + 5;
    if (ay - fy < 20) { const mid = (ay + fy) / 2; fy = mid - 10; ay = mid + 10; }
    const picture = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Outdoor feels-like temperature peaks at ${Math.round(Math.max(...feels))} °C and air temperature at ${Math.round(Math.max(...air))} °C. The limit is ${limit} °C.` },
      svg("rect", { x: from, y: pad.t, width: to - from, height: H - pad.t - pad.b, class: "schoolday" }),
      text(from + 8, pad.t + 16, "Possible school hours", "c-note"),
      ticks.map((t) => [svg("line", { x1: pad.l, x2: W - pad.r, y1: y(t), y2: y(t), class: "grid" }), text(pad.l - 8, y(t) + 5, `${t}°`, "c-axis", "end")]),
      [0, 6, 12, 18].map((t) => text(x(t), H - 8, clock(t * 60), "c-axis", t ? "middle" : "start")),
      svg("line", { x1: pad.l, x2: W - pad.r, y1: y(limit), y2: y(limit), class: "limit" }),
      text(pad.l + 4, y(limit) - 7, `Limit ${limit} °C`, "c-note"),
      svg("path", { d: line(air), class: "l-air" }), svg("path", { d: line(feels), class: "l-feels" }),
      W >= 560 && [text(W - pad.r + 10, fy, "Feels like", "c-name"), text(W - pad.r + 10, ay, "Air", "c-name")],
      cross);
    const point = (event) => {
      const box = picture.getBoundingClientRect();
      const i = Math.max(0, Math.min(23, Math.round(((event.clientX - box.left - pad.l) / (W - pad.l - pad.r)) * 23)));
      const [l, a, b] = cross.children;
      l.setAttribute("x1", x(i)); l.setAttribute("x2", x(i));
      a.setAttribute("cx", x(i)); a.setAttribute("cy", y(feels[i]));
      b.setAttribute("cx", x(i)); b.setAttribute("cy", y(air[i]));
      cross.setAttribute("visibility", "visible");
      readout.textContent = `${clock(i * 60)}: feels like ${feels[i].toFixed(1)} °C, air ${air[i].toFixed(1)} °C`;
    };
    picture.addEventListener("pointermove", point);
    picture.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); rest(); });
    const rest = () => { readout.textContent = W < 560 ? "Dark line: feels like. Green line: air." : "Point at the chart to read each hour."; };
    rest();
    replace(chart, picture);
    title.textContent = `Outdoors, ${weather.observed ? longDate(weather.date) : `forecast for ${longDate(weather.date)}`}`;
  }
  let width = 0;
  const watcher = new ResizeObserver(() => { if (chart.clientWidth !== width) { width = chart.clientWidth; draw(); } });
  watcher.observe(chart);

  return function show(next) {
    view = next;
    const { weather } = view;
    keepFocus(choices, () => replace(choices, WEATHERS.map((w) => {
      const [name, date] = w.label.split(/ \((?=\d)/);
      const peak = Math.max(...w.weather.hourly.map(feelsAt));
      return h("button", { type: "button", "aria-pressed": String(w.id === weather.id), onclick: () => onWeather(w.weather) },
        h("b", {}, DAY_NAMES[w.id] ?? name), h("span", {}, `${date.replace(")", "")}, outdoors feels up to ${deg(peak)}`));
    })));
    all.value = ALL_DAYS.some((d) => d.id === weather.id) ? weather.id : "";
    draw();
  };
}

export const usable = (weather) => validateWeather(weather).ok;
