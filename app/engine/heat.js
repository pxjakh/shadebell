// Heat index ("feels like") exactly as the US National Weather Service computes it.
// https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml
// Everything public is in °C; the published regression is in °F, so we convert inside.

const toF = (c) => (c * 9) / 5 + 32;
const toC = (f) => ((f - 32) * 5) / 9;

/** Saturation vapour pressure, hPa (Magnus form, Alduchov & Eskridge 1996 coefficients). */
function vapourPressure(tempC) {
  return 6.1094 * Math.exp((17.625 * tempC) / (243.04 + tempC));
}

/** Relative humidity (0..100) from air temperature and dew point. */
export function rhFromDew(tempC, dewC) {
  const rh = (100 * vapourPressure(dewC)) / vapourPressure(tempC);
  return Math.min(100, Math.max(0, rh));
}

/** NWS heat index with °F in and out: Steadman average, then Rothfusz plus adjustments. */
export function heatIndexF(t, rh) {
  const simple = 0.5 * (t + 61 + (t - 68) * 1.2 + rh * 0.094);
  const average = (simple + t) / 2;
  if (average < 80) return average;

  let hi =
    -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh -
    0.00683783 * t * t - 0.05481717 * rh * rh + 0.00122874 * t * t * rh +
    0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh;

  if (rh < 13 && t >= 80 && t <= 112) {
    hi -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(t - 95)) / 17);
  } else if (rh > 85 && t >= 80 && t <= 87) {
    hi += ((rh - 85) / 10) * ((87 - t) / 5);
  }
  return hi;
}

export function heatIndexC(tempC, rh) {
  return toC(heatIndexF(toF(tempC), Math.min(100, Math.max(0, rh))));
}

/** NWS bands: 80, 90, 103 and 125 °F, shown to one decimal in °C. */
export const HEAT_BANDS = [
  { key: "comfortable", label: "Comfortable", minC: -Infinity },
  { key: "caution", label: "Caution", minC: 26.7 },
  { key: "extreme-caution", label: "Extreme caution", minC: 32.2 },
  { key: "danger", label: "Danger", minC: 39.4 },
  { key: "extreme-danger", label: "Extreme danger", minC: 51.7 },
];

export function heatBand(feelsC) {
  let band = HEAT_BANDS[0];
  for (const b of HEAT_BANDS) if (feelsC >= b.minC) band = b;
  return { ...band };
}
