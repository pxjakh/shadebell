// Room by hour heat map.
import { h, replace, clock, deg, deg1, heatStep } from "./dom.js";
import { feelsLike, ROOM_TYPES } from "../engine/roomModel.js";
import { slotGrid } from "../engine/planner.js";

export function showRooms(root, view, mode, onMode) {
  const { school, weather, power } = view;
  const { periodMin } = school.settings;
  const slots = slotGrid(school);
  const typical = Math.round(school.classes.reduce((n, c) => n + c.size, 0) / school.classes.length);
  const heat = school.rooms.map((room) => ({
    room,
    cells: slots.map((t) => feelsLike(room, mode === "empty" ? 0 : Math.min(typical, room.capacity), t, periodMin, weather, power)),
  }));
  const mean = (r) => r.cells.reduce((n, c) => n + c.feelsC, 0) / r.cells.length;
  const ranked = [...heat].sort((a, b) => mean(a) - mean(b));
  const noon = slots.reduce((best, t) => (Math.abs(t - 750) < Math.abs(best - 750) ? t : best), slots[0]);
  const at = slots.indexOf(noon);
  const byNoon = [...heat].sort((a, b) => a.cells[at].feelsC - b.cells[at].feelsC);
  const cool = byNoon[0], warm = byNoon.at(-1);
  const gap = warm.cells[at].feelsC - cool.cells[at].feelsC;
  const button = (id, text) => h("button", { type: "button", "aria-pressed": String(mode === id), onclick: () => onMode(id) }, text);

  replace(root,
    h("div", { class: "head" },
      h("h2", {}, gap >= 1 ? `At ${clock(noon)}, ${cool.room.name} feels ${Math.round(gap)} °C cooler than ${warm.room.name}.` : "All rooms feel about the same at midday."),
      h("p", {}, `Estimated feels-like temperature, coolest room first. ${mode === "empty" ? "Assumes every room is empty." : `Assumes a typical class of ${typical} in every room, or a full room if it holds fewer.`}${power.outage ? ` Fans stop from ${clock(power.start)} to ${clock(power.end)}.` : ""}`),
      h("div", { class: "seg on-light", role: "group", "aria-label": "Who is in the room" }, button("typical", "With a typical class"), button("empty", "Empty rooms"))),
    h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Room heat table" },
      h("table", { class: "heat" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Room"), slots.map((t) => h("th", { scope: "col" }, clock(t))))),
        h("tbody", {}, ranked.map(({ room, cells }) => h("tr", {},
          h("th", { scope: "row" }, h("b", {}, room.name), h("span", {}, ROOM_TYPES[room.type].label)),
          cells.map((c, i) => h("td", { class: `${heatStep(c.feelsC, school.settings)}${c.feelsC >= school.settings.hotLimitC ? " hot" : ""}`, title: `${room.name}, ${clock(slots[i])}: feels like ${deg1(c.feelsC)}, air ${deg1(c.airC)}` }, deg(c.feelsC)))))))));
}
