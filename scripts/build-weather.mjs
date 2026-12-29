#!/usr/bin/env node
// Builds app/data/dhaka-2024.js from NOAA Integrated Surface Database observations.
//
//   node scripts/build-weather.mjs                 offline, from the committed extract
//   node scripts/build-weather.mjs --from FILE     from a full station CSV on disk; refreshes the extract
//   node scripts/build-weather.mjs --fetch         downloads the station CSV; refreshes the extract
//
// The CSV is untrusted input: only dates, numbers and quality codes are read from it,
// and no text from it reaches the generated module.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseCsv, toCsv } from "../app/data/csv.js";
import { sunTimes } from "../app/engine/weather.js";

export const SOURCE_URL = "https://noaa-global-hourly-pds.s3.amazonaws.com/2024/41922099999.csv";
export const EXTRACT_PATH = fileURLToPath(new URL("./raw/dhaka-2024-extract.csv", import.meta.url));
export const OUTPUT_PATH = fileURLToPath(new URL("../app/data/dhaka-2024.js", import.meta.url));
const STATION = { id: "41922099999", name: "Dhaka, Hazrat Shahjalal International Airport", latDeg: 23.8433, lonDeg: 90.3978 };
const UTC_OFFSET_H = 6; // Bangladesh, no daylight saving
const FIRST_DAY = "2024-04-01";
const LAST_DAY = "2024-05-10";
const MIN_OBSERVED_HOURS = 20;
const MAX_GAP_HOURS = 3; // longest run of missing hours that is filled by interpolation
const COLUMNS = ["STATION", "DATE", "CIG", "TMP", "DEW", "GA1", "GA2", "GA3"];

// ISD quality codes: 0/1/4/5 passed checks, 9 passed gross limits. 2/3/6/7 are suspect or erroneous.
const GOOD_QUALITY = new Set(["0", "1", "4", "5", "9"]);
const HOUR_MS = 3600000;

/** "+0345,1" -> 34.5; null when missing, malformed, badly flagged or physically impossible. */
export function readTenths(field) {
  const m = /^([+-]\d{4}),([0-9A-Z])$/.exec(field ?? "");
  if (!m || m[1] === "+9999" || !GOOD_QUALITY.has(m[2])) return null;
  const c = Number(m[1]) / 10;
  return c >= -90 && c <= 60 ? c : null;
}

/** Highest reported cloud cover in oktas; null when unknown. No layers plus an unlimited ceiling means clear. */
export function readOktas(row) {
  let max = null;
  for (const col of ["GA1", "GA2", "GA3"]) {
    const m = /^(\d\d),([0-9A-Z]),/.exec(row[col] ?? "");
    if (m && Number(m[1]) <= 8 && GOOD_QUALITY.has(m[2])) max = Math.max(max ?? 0, Number(m[1]));
  }
  if (max === null && !row.GA1 && /^22000,[01459],/.test(row.CIG ?? "")) return 0;
  return max;
}

// Kasten & Czeplak (1980): share of clear-sky sunshine energy left under N oktas of cloud.
const cloudTransmission = (oktas) => 1 - 0.75 * (oktas / 8) ** 3.4;

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (v, places) => Number(v.toFixed(places));
const dayStartMs = (date) => Date.parse(`${date}T00:00:00Z`) - UTC_OFFSET_H * HOUR_MS;

export function readRows(csvText) {
  const [header, ...lines] = parseCsv(csvText);
  const index = COLUMNS.map((c) => header.indexOf(c));
  const missing = COLUMNS.filter((_, i) => index[i] < 0);
  if (missing.length) throw new Error(`Weather CSV has no column ${missing.join(", ")}`);
  const from = dayStartMs(FIRST_DAY);
  const to = dayStartMs(LAST_DAY) + 24 * HOUR_MS;
  return lines
    .map((line) => Object.fromEntries(COLUMNS.map((c, i) => [c, line[index[i]] ?? ""])))
    .filter((row) => {
      if (row.STATION !== STATION.id || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(row.DATE)) return false;
      const t = Date.parse(`${row.DATE}Z`);
      return t >= from && t < to;
    });
}

export function buildDays(rows) {
  const first = dayStartMs(FIRST_DAY);
  const nDays = Math.round((dayStartMs(LAST_DAY) - first) / (24 * HOUR_MS)) + 1;
  // One bin per local clock hour. A 09:30 report counts towards hour 9, with the 09:00 one.
  const bins = Array.from({ length: nDays * 24 }, () => ({ temp: [], dew: [], cloud: [] }));
  for (const row of rows) {
    const bin = bins[Math.floor((Date.parse(`${row.DATE}Z`) - first) / HOUR_MS)];
    const temp = readTenths(row.TMP);
    const dew = readTenths(row.DEW);
    // Both or neither, so an hour never mixes temperature and dew point from different reports.
    if (temp !== null && dew !== null) {
      bin.temp.push(temp);
      bin.dew.push(Math.min(dew, temp));
    }
    const oktas = readOktas(row);
    if (oktas !== null) bin.cloud.push(cloudTransmission(oktas));
  }
  const hours = bins.map((b) => (b.temp.length ? { tempC: mean(b.temp), dewC: mean(b.dew) } : null));

  // Fill short gaps along the continuous record, so a gap over midnight uses both neighbouring days.
  const filled = hours.slice();
  for (let i = 0; i < hours.length; i++) {
    if (hours[i]) continue;
    let end = i;
    while (end < hours.length && !hours[end]) end++;
    const before = hours[i - 1];
    const after = hours[end];
    if (before && after && end - i <= MAX_GAP_HOURS) {
      for (let k = i; k < end; k++) {
        const w = (k - i + 1) / (end - i + 1);
        filled[k] = {
          tempC: before.tempC + w * (after.tempC - before.tempC),
          dewC: before.dewC + w * (after.dewC - before.dewC),
        };
      }
    }
    i = end;
  }

  const days = [];
  const dropped = [];
  for (let d = 0; d < nDays; d++) {
    const date = new Date(first + (d * 24 + UTC_OFFSET_H) * HOUR_MS).toISOString().slice(0, 10);
    const observedHours = hours.slice(d * 24, d * 24 + 24).filter(Boolean).length;
    const day = filled.slice(d * 24, d * 24 + 24);
    if (observedHours < MIN_OBSERVED_HOURS) {
      dropped.push({ date, observedHours, reason: `fewer than ${MIN_OBSERVED_HOURS} observed hours` });
      continue;
    }
    if (day.some((h) => !h)) {
      dropped.push({ date, observedHours, reason: `part of a gap longer than ${MAX_GAP_HOURS} hours, too long to interpolate` });
      continue;
    }
    const { sunrise, sunset } = sunTimes({ date, latDeg: STATION.latDeg, lonDeg: STATION.lonDeg, utcOffsetH: UTC_OFFSET_H });
    const daylight = bins
      .slice(d * 24, d * 24 + 24)
      .filter((b, h) => b.cloud.length && h * 60 + 30 > sunrise && h * 60 + 30 < sunset)
      .map((b) => mean(b.cloud));
    const highC = Math.max(...day.map((h) => h.tempC));
    days.push({
      id: `dhaka-${date}`,
      label: `Dhaka, ${Number(date.slice(8))} ${date.slice(5, 7) === "04" ? "April" : "May"} 2024 (high ${Math.round(highC)} °C)`,
      date,
      observed: true,
      source: `NOAA Integrated Surface Database, station ${STATION.id}, ${STATION.name}`,
      latDeg: STATION.latDeg,
      sunrise,
      sunset,
      sunFactor: daylight.length ? round(mean(daylight), 2) : 1,
      observedHours,
      interpolatedHours: 24 - observedHours,
      hourly: day.map((h, i) => ({ h: i, tempC: round(h.tempC, 2), dewC: round(h.dewC, 2) })),
    });
  }
  return { days, dropped };
}

export function renderModule({ days, dropped }) {
  const dayText = days.map((day) => {
    const { hourly, ...meta } = day;
    const hours = hourly.map((h) => `      { h: ${h.h}, tempC: ${h.tempC}, dewC: ${h.dewC} },`).join("\n");
    const fields = Object.entries(meta).map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`).join("\n");
    return `  {\n${fields}\n    hourly: [\n${hours}\n    ],\n  },`;
  });
  return `// GENERATED by scripts/build-weather.mjs. Do not edit by hand; run: node scripts/build-weather.mjs
//
// Observed weather, ${STATION.name}, ${FIRST_DAY} to ${LAST_DAY}.
// Source: NOAA Integrated Surface Database (US Government work, public domain)
//   ${SOURCE_URL}
// Reports are averaged into local clock hours (UTC+${UTC_OFFSET_H}), so hour 9 is the mean of the 09:00 and 09:30 reports.
// interpolatedHours counts the hours of each day filled in linearly (gaps of up to ${MAX_GAP_HOURS} hours only).
// sunFactor is the daylight mean of 1 - 0.75 * (N/8)^3.4 (Kasten & Czeplak 1980), N being the largest cloud
//   layer reported, in oktas. Airport reports leave out high thin cloud and haze, so it leans sunny.
// sunrise and sunset are calculated (NOAA solar equations), in minutes after local midnight.

export const DHAKA_2024 = [
${dayText.join("\n")}
];

// Days in the range that are left out, and why.
export const DHAKA_2024_DROPPED = [
${dropped.map((d) => `  { date: "${d.date}", observedHours: ${d.observedHours}, reason: ${JSON.stringify(d.reason)} },`).join("\n")}
];
`;
}

export const renderExtract = (rows) => toCsv([COLUMNS, ...rows.map((r) => COLUMNS.map((c) => r[c]))]);

async function main(args) {
  let input = EXTRACT_PATH;
  let text;
  if (args[0] === "--fetch" && args.length === 1) {
    input = SOURCE_URL;
    const res = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    text = await res.text();
  } else if (args[0] === "--from" && args.length === 2) {
    input = args[1];
  } else if (args.length) {
    throw new Error("Usage: node scripts/build-weather.mjs [--fetch | --from FILE]");
  }
  text ??= await readFile(input, "utf8");
  const rows = readRows(text);
  const built = buildDays(rows);
  if (!built.days.length) throw new Error("No usable days found in the weather CSV");
  if (input !== EXTRACT_PATH) await writeFile(EXTRACT_PATH, renderExtract(rows));
  await writeFile(OUTPUT_PATH, renderModule(built));
  console.log(`${built.days.length} days written from ${rows.length} reports (${input})`);
  for (const d of built.dropped) console.log(`dropped ${d.date}: ${d.observedHours} observed hours, ${d.reason}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
