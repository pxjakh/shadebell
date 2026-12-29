// Everything the app and the evaluation need as built-in data.
import { DHAKA_2024, DHAKA_2024_DROPPED } from "./dhaka-2024.js";
import { SCHOOLS } from "./schools.js";

export { SCHOOLS };

/** Every usable observed day, for the evaluation. */
export const ALL_DAYS = DHAKA_2024;
export const DROPPED_DAYS = DHAKA_2024_DROPPED;

const pick = (date, label) => {
  const weather = DHAKA_2024.find((d) => d.date === date);
  if (!weather) throw new Error(`No observed weather for ${date}`);
  return { id: weather.id, label: `${label} (${Number(date.slice(8))} ${date.slice(5, 7) === "04" ? "April" : "May"} 2024)`, weather };
};

// Chosen from the data, by feels-like temperature (heat index) over school hours, 09:00 to 15:00:
//   9 May     complete record, ordinary sun, high 33 °C, feels up to 37 °C. The mild day. Cooler days in
//             the set are storm or overcast days, which would flatter any plan.
//   6 May     high 27.5 °C, a cloudy day when there is nothing to fix.
//   20 April  one of the two hottest by thermometer (40 °C), but dry: feels up to 44 °C.
//   29 April  the other 40 °C day, with the warmest night and early morning of the set.
//   30 April  "only" 39 °C but humid: feels up to 48 °C, the highest peak and the highest school-hours mean.
export const WEATHERS = [
  pick("2024-05-09", "Mild day"),
  pick("2024-05-06", "Cool, cloudy day"),
  pick("2024-04-20", "Heatwave, dry 40 °C"),
  pick("2024-04-29", "Heatwave, 40 °C, schools ordered shut"),
  pick("2024-04-30", "Heatwave, hottest-feeling day"),
];

export const DEFAULTS = {
  schoolId: "city",
  mildWeatherId: "dhaka-2024-05-09",
  // 29 April 2024 is the day the High Court ordered schools shut again (docs/RESEARCH.md). It is not the
  // hottest-feeling day: that is 30 April, which is in the picker and in the evaluation.
  heatWeatherId: "dhaka-2024-04-29",
  // An example load-shedding window, not a record of a real power cut. It covers the hottest lessons.
  power: { outage: true, start: 720, end: 840 }, // 12:00 to 14:00
};
