// How hot a room gets, and how hot it feels to a class sitting in it.
// The equations, sources and limits are written up in docs/MODEL.md.

import { heatIndexC, rhFromDew } from "./heat.js";

export const STEPS = 96;
export const STEP_MIN = 15;

// roofGainC: extra °C at noon under a clear sky with no shade, once the building has caught up.
// tauH:      hours the room takes to close about two thirds of the distance to that temperature.
// baseC:     constant offset from outdoors.
// open:      no walls, so body heat is carried away.
export const ROOM_TYPES = {
  "metal-roof": {
    label: "Metal roof", roofGainC: 3, tauH: 0.5, baseC: 0,
    note: "Heats and cools within the hour; worst around midday.",
  },
  "concrete-top-floor": {
    label: "Concrete, top floor", roofGainC: 3, tauH: 4, baseC: 0,
    note: "The roof slab stores sun and gives it back in the afternoon.",
  },
  "concrete-ground-floor": {
    label: "Concrete, ground floor", roofGainC: 0.5, tauH: 6, baseC: 0,
    note: "Slow to warm; usually the coolest indoor room at midday.",
  },
  "thatch-or-insulated": {
    label: "Thatch or insulated roof", roofGainC: 1, tauH: 1.5, baseC: 0,
    note: "The roof keeps most of the sun out but the room follows outdoor air.",
  },
  "outdoor-shade": {
    label: "Outdoors in shade", roofGainC: 1, tauH: 0, baseC: 0, open: true,
    note: "Outdoor air plus a little sun that gets through the shade.",
  },
};

export const MODEL_PARAMS = {
  childSensibleW: 57,        // body heat each child adds to the air, W
  volumePerPlaceM3: 3,       // room volume per place of capacity, m3
  airHeatWhPerM3K: 0.33,     // heat held by air, Wh per m3 per °C (physical constant)
  airChangesPerH: { low: 4, medium: 10, high: 20 },
  surfaceWPerKPerPlace: 20,  // heat taken up by walls, floor and roof, W per °C per place
  peopleMaxC: 4,             // cap on air warming by people, °C
  moistureGPerChildH: 0,     // water vapour per child, g/h. 0 = same dew point as outdoors
  dewPerGramM3: 0.8,         // °C of dew point per extra g/m3 of vapour near 25 °C
  moistureMaxC: 1.5,         // cap on the dew point rise, °C
  fanMaxC: 1.5,                // most that a fan lowers feels-like, °C
  fanFullBelowC: 35,         // full fan benefit up to this air temperature
  fanZeroAtC: 38,            // no fan benefit from this air temperature up
  activityC: 3,              // added to feels-like for physical activity, °C
  modelErrorC: 1.5,          // typical error of feels-like (standard deviation), used only by the planner
  roomTypes: {},             // per-type overrides, e.g. { "metal-roof": { roofGainC: 7 } }
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function mergeParams(params) {
  if (!params) return MODEL_PARAMS;
  return {
    ...MODEL_PARAMS, ...params,
    airChangesPerH: { ...MODEL_PARAMS.airChangesPerH, ...params.airChangesPerH },
  };
}

function roomType(room, p) {
  const base = ROOM_TYPES[room.type];
  if (!base) throw new Error(`Unknown room type "${room.type}" in room ${room.id}`);
  return { ...base, ...p.roomTypes?.[room.type] };
}

/** Sun height as a share of its noon height: 0 at sunrise and sunset, 1 midway between. */
export function sunFraction(weather, minute) {
  const { sunrise, sunset } = weather;
  if (minute <= sunrise || minute >= sunset) return 0;
  const angle = (m) => (2 * Math.PI * m) / 1440;
  const edge = Math.cos(angle((sunset - sunrise) / 2));
  return Math.max(0, (Math.cos(angle(minute - (sunrise + sunset) / 2)) - edge) / (1 - edge));
}

/** 15-minute outdoor series, linear between hours; hour 23 runs into hour 0. */
function outdoorSeries(weather, key) {
  const out = new Float64Array(STEPS);
  for (let i = 0; i < STEPS; i++) {
    const h = Math.floor(i / 4), f = (i % 4) / 4;
    out[i] = weather.hourly[h][key] * (1 - f) + weather.hourly[(h + 1) % 24][key] * f;
  }
  return out;
}

/** Air temperature of the empty room every 15 minutes, for a run of identical days. */
export function roomAirSeries(room, weather, params) {
  const type = roomType(room, mergeParams(params));
  const target = outdoorSeries(weather, "tempC");
  for (let i = 0; i < STEPS; i++) {
    target[i] += type.baseC +
      type.roofGainC * sunFraction(weather, i * STEP_MIN) * weather.sunFactor * (1 - room.shade);
  }
  if (!(type.tauH > 0)) return target;

  // Exact step of dT/dt = (target - T) / tau with the target held over each quarter hour.
  const keep = Math.exp(-(STEP_MIN / 60) / type.tauH);
  const air = new Float64Array(STEPS);
  let t = target.reduce((a, b) => a + b, 0) / STEPS;
  for (let day = 0; day < 400; day++) {
    const before = t;
    for (let i = 0; i < STEPS; i++) {
      t = target[i] + (t - target[i]) * keep;
      air[i] = t;
    }
    if (Math.abs(t - before) < 1e-6) break;
  }
  return air;
}

/** Mean of a 15-minute series over a lesson. */
function meanOver(series, start, dur) {
  const n = Math.max(1, Math.ceil(dur / STEP_MIN));
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const x = (((start + ((k + 0.5) * dur) / n) / STEP_MIN) % STEPS + STEPS) % STEPS;
    const i = Math.floor(x), f = x - i;
    sum += series[i] * (1 - f) + series[(i + 1) % STEPS] * f;
  }
  return sum / n;
}

export function inOutage(start, dur, power) {
  return !!power?.outage && start < power.end && start + dur > power.start;
}

/**
 * Prepares one day so that many lessons can be scored quickly.
 * Returns (room, size, start, dur, active) => same object as feelsLike().
 */
export function dayModel(weather, power, params) {
  const p = mergeParams(params);
  const outT = outdoorSeries(weather, "tempC");
  const outD = outdoorSeries(weather, "dewC");
  const seriesOf = new Map();

  return (room, size, start, dur, active = false) => {
    let series = seriesOf.get(room);
    if (!series) seriesOf.set(room, (series = roomAirSeries(room, weather, params)));
    const type = roomType(room, p);
    const outAir = meanOver(outT, start, dur);
    const outDew = Math.min(outAir, meanOver(outD, start, dur));
    const emptyAir = meanOver(series, start, dur);
    const calibratedAir = emptyAir + (room.calibrationC || 0);

    let peopleAir = 0, dew = outDew;
    if (!type.open && room.kind !== "outdoor") {
      const ach = p.airChangesPerH[room.vent];
      if (ach === undefined) throw new Error(`Unknown vent level "${room.vent}" in room ${room.id}`);
      const places = Math.max(1, room.capacity);
      const airflow = ach * places * p.volumePerPlaceM3; // m3 per hour
      const conductance = airflow * p.airHeatWhPerM3K + places * p.surfaceWPerKPerPlace;
      peopleAir = Math.min(p.peopleMaxC, (p.childSensibleW * size) / conductance);
      dew += Math.min(p.moistureMaxC, ((p.moistureGPerChildH * size) / airflow) * p.dewPerGramM3);
    }
    const airC = calibratedAir + peopleAir;
    const rh = rhFromDew(airC, dew);

    // Each part is the step in feels-like as one thing is added, so the parts sum to feelsC.
    const f0 = heatIndexC(outAir, rhFromDew(outAir, outDew));
    const f1 = heatIndexC(emptyAir, rhFromDew(emptyAir, outDew));
    const f2 = heatIndexC(calibratedAir, rhFromDew(calibratedAir, outDew));
    const f3 = heatIndexC(airC, rh);
    const fanOn = !!room.fans && !!room.power && !inOutage(start, dur, power);
    const fanC = fanOn
      ? -p.fanMaxC * clamp((p.fanZeroAtC - airC) / (p.fanZeroAtC - p.fanFullBelowC), 0, 1) + 0
      : 0;
    const activityC = active ? p.activityC : 0;
    // Rounded to 0.001 °C: Math.exp and Math.cos differ in the last bit between JavaScript engines,
    // and every plan and score must come out the same in all of them.
    const exact = f3 + fanC + activityC;
    const feelsC = Math.round(exact * 1000) / 1000;
    return {
      feelsC,
      airC, rh, fanOn,
      parts: {
        outdoorC: f0 + (feelsC - exact), buildingC: f1 - f0, peopleC: f3 - f2,
        fanC, activityC, calibrationC: f2 - f1,
      },
    };
  };
}

export function feelsLike(room, size, start, dur, weather, power, opts = {}) {
  return dayModel(weather, power, opts.params)(room, size, start, dur, !!opts.active);
}
