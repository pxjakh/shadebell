// Weather helpers that need no network: sunrise/sunset, and a full day of hourly weather
// from the high, low and humidity a head teacher can hear on the radio. Pure functions.

const RAD = Math.PI / 180;
const PEAK_HOUR = 15; // local clock hour of the afternoon maximum

/** Is this a real calendar date written YYYY-MM-DD? */
export function isIsoDate(s) {
  const m = typeof s === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return d >= 1 && d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}

function need(value, name, min, max, hint = "") {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`${name} must be a number.`);
  if (value < min || value > max) throw new RangeError(`${name} must be between ${min} and ${max}, got ${value}.${hint}`);
  return value;
}

/**
 * Sunrise and sunset in minutes after local midnight, from the NOAA solar calculator equations
 * (after Meeus, Astronomical Algorithms), zenith 90.833° to allow for refraction and the sun's radius.
 * Evaluated at local noon, good to about a minute away from the polar circles.
 * Midnight sun returns 0 and 1440; polar night returns 720 and 720.
 */
export function sunTimes({ date, latDeg, lonDeg, utcOffsetH }) {
  if (!isIsoDate(date)) throw new RangeError("date must be a real date written YYYY-MM-DD.");
  need(latDeg, "Latitude", -90, 90);
  need(lonDeg, "Longitude", -180, 180);
  need(utcOffsetH, "UTC offset (hours)", -12, 14);

  const [y, m, d] = date.split("-").map(Number);
  const julianDay = Date.UTC(y, m - 1, d) / 86400000 + 2440587.5 + (12 - utcOffsetH) / 24;
  const T = (julianDay - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const ecc = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const centre =
    Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * M * RAD) * 0.000289;
  const omega = (125.04 - 1934.136 * T) * RAD;
  const lambda = (L0 + centre - 0.00569 - 0.00478 * Math.sin(omega)) * RAD;
  const obliquity =
    (23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - 0.001813 * T))) / 60) / 60 + 0.00256 * Math.cos(omega)) * RAD;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(lambda));
  const k = Math.tan(obliquity / 2) ** 2;
  const l0 = L0 * RAD;
  const m0 = M * RAD;
  const equationOfTimeMin =
    (4 / RAD) *
    (k * Math.sin(2 * l0) - 2 * ecc * Math.sin(m0) + 4 * ecc * k * Math.sin(m0) * Math.cos(2 * l0) -
      0.5 * k * k * Math.sin(4 * l0) - 1.25 * ecc * ecc * Math.sin(2 * m0));

  const lat = latDeg * RAD;
  const cosHour =
    Math.cos(90.833 * RAD) / (Math.cos(lat) * Math.cos(declination)) - Math.tan(lat) * Math.tan(declination);
  if (cosHour <= -1) return { sunrise: 0, sunset: 1440 };
  if (cosHour >= 1) return { sunrise: 720, sunset: 720 };
  const halfDayMin = (4 * Math.acos(cosHour)) / RAD;
  const noon = 720 - 4 * lonDeg - equationOfTimeMin + utcOffsetH * 60;
  const clamp = (v) => Math.min(1440, Math.max(0, Math.round(v)));
  return { sunrise: clamp(noon - halfDayMin), sunset: clamp(noon + halfDayMin) };
}

// Magnus saturation vapour pressure (Alduchov & Eskridge 1996 constants), hPa.
const satVapour = (tC) => 6.1094 * Math.exp((17.625 * tC) / (tC + 243.04));

/**
 * Hourly weather for one day from a simple forecast. observed is always false.
 *
 * Temperature: half-cosine rise from the low (the clock hour nearest sunrise) to the high at 15:00,
 *   then a half-cosine fall to the next morning's low. Tomorrow is assumed to be like today.
 * Humidity: humidityPct is the MEAN relative humidity over the 24 hours, not the morning or
 *   afternoon figure. The dew point is held constant at the value which gives that mean, and is
 *   never allowed above the air temperature. If a forecast gives a morning and an afternoon
 *   humidity, pass their average.
 * Sun: clear sky (sunFactor 1), the cautious assumption.
 *
 * Without lonDeg/utcOffsetH, one is derived from the other (15° per hour); without both,
 * solar noon is taken as about 12:00 on the clock.
 * Throws RangeError with a message fit to show the user.
 */
export function weatherFromHighLow({ highC, lowC, humidityPct, date, latDeg, lonDeg, utcOffsetH }) {
  const hint = " Enter °C, not °F.";
  need(highC, "The high temperature (°C)", -30, 55, highC > 55 ? hint : "");
  need(lowC, "The low temperature (°C)", -40, 50, lowC > 50 ? hint : "");
  if (lowC > highC) throw new RangeError("The low temperature is above the high temperature. Please check both.");
  need(humidityPct, "Humidity (%)", 1, 100);
  const offset = utcOffsetH ?? (lonDeg === undefined || lonDeg === null ? 0 : Math.round(lonDeg / 15));
  const lon = lonDeg ?? Math.max(-180, Math.min(180, offset * 15));
  const { sunrise, sunset } = sunTimes({ date, latDeg, lonDeg: lon, utcOffsetH: offset });

  // Polar and other odd cases still need the low to come some hours before 15:00.
  const lowHour = Math.min(11, Math.max(0, Math.round(sunrise / 60)));
  const temps = Array.from({ length: 24 }, (_, h) => {
    const rising = h >= lowHour && h <= PEAK_HOUR;
    const progress = rising
      ? (h - lowHour) / (PEAK_HOUR - lowHour)
      : 1 - ((h - PEAK_HOUR + 24) % 24) / (24 - PEAK_HOUR + lowHour);
    return lowC + ((highC - lowC) * (1 - Math.cos(Math.PI * progress))) / 2;
  });

  const meanRh = (dewC) => temps.reduce((sum, t) => sum + Math.min(100, (100 * satVapour(dewC)) / satVapour(t)), 0) / 24;
  let lo = -100;
  let hi = highC;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (meanRh(mid) < humidityPct) lo = mid;
    else hi = mid;
  }
  const round = (v) => Math.round(v * 100) / 100;
  return {
    id: `forecast-${date}`,
    label: `Forecast for ${date}: high ${highC} °C, low ${lowC} °C`,
    date,
    observed: false,
    source: "Estimated from a high, a low and a mean humidity. Not an observation.",
    latDeg,
    sunrise,
    sunset,
    sunFactor: 1,
    hourly: temps.map((t, h) => ({ h, tempC: round(t), dewC: round(Math.min(t, hi)) })),
  };
}
