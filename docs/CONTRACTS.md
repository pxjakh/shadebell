# ShadeBell interface contracts (frozen)

Plain ES modules, zero runtime dependencies, no network calls, no API keys. Engine code is pure:
no DOM, no `Date.now()`, no `Math.random()`. All times are minutes after local midnight (`540` = 09:00).
All temperatures are °C. "Feels like" is the US National Weather Service heat index, in °C.

Changing a signature here needs the architect's sign-off. Adding optional fields is fine.

## File ownership

| Path | Owner |
|---|---|
| `app/engine/{heat,roomModel,planner,metrics,explain}.js`, `tests/engine*.test.mjs`, `docs/MODEL.md` | Core engine |
| `app/engine/{validate,weather}.js`, `app/data/*`, `scripts/*`, `server.mjs`, `Makefile`, `tests/data*.test.mjs` | Data pipeline |
| `docs/RESEARCH.md` | Research |
| `app/index.html`, `app/ui/*`, `app/css/*`, `app/sw.js`, `app/manifest.webmanifest`, icons, root `index.html` | Interface |
| `tests/qa*`, `docs/QA.md` | QA |
| `eval/*`, `README.md`, `LICENSE`, `docs/DEVPOST.md` | Benchmark and submission |
| `demo/*`, `docs/CONTRACTS.md` | Architect |

## Data types

```js
School = {
  schemaVersion: 1, name, synthetic: boolean, note,
  settings: {
    periodMin: 45,          // length of one slot
    earliestStart: 405,     // 06:45, grid origin; slots are earliestStart + k*periodMin
    latestEnd: 990,         // 16:30
    maxRun: 3,              // most lessons a class may have in a row without a free slot
    maxGap: 2,              // most consecutive free slots inside a class's day
    hotLimitC: 39.4,        // "hot" when feels-like >= this (NWS "Danger", 103 °F)
    severeLimitC: 46        // display band only
  },
  rooms:   [{ id, name, type, vent, shade, capacity, fans: boolean, power: boolean,
              kind: "classroom"|"lab"|"hall"|"outdoor", calibrationC: 0 }],
              // type: key of ROOM_TYPES; vent: "low"|"medium"|"high"; shade: 0..1
  classes: [{ id, name, size, ageNote }],
  teachers:[{ id, name }],
  lessons: [{ id, classId, teacherId, subject, start, roomId,   // the normal timetable
              needsPower: boolean, active: boolean,             // active = physical activity
              fixed: boolean,                                   // must keep its normal start
              needsKind: null | "lab" | "hall" | "outdoor" }]
}

Weather = {
  id, label, date: "YYYY-MM-DD", observed: boolean, source,
  latDeg, sunrise, sunset,              // minutes
  sunFactor: 0..1,                      // 1 = clear sky
  hourly: [{ h: 0..23, tempC, dewC }]   // exactly 24, in order
}

Power = { outage: boolean, start, end }  // minutes; ignored when outage is false

Plan = {
  id: "normal"|"earlier"|"short"|"shadebell", label,
  assignments: [{ lessonId, start, roomId, held: boolean }]  // held:false = lesson hours lost
}
```

## Engine API

```js
// heat.js
rhFromDew(tempC, dewC) -> 0..100
heatIndexC(tempC, rh) -> °C                 // NWS algorithm incl. Steadman branch and both adjustments
heatBand(feelsC) -> { key, label, minC }    // comfortable, caution, extreme-caution, danger, extreme-danger

// roomModel.js
ROOM_TYPES                                  // { key: { label, roofGainC, tauH, baseC, note } }
MODEL_PARAMS                                // every other coefficient, documented; overridable
roomAirSeries(room, weather, params?) -> Float64Array(96)        // 15-min air temp, no occupants
feelsLike(room, size, start, dur, weather, power, opts?) ->
  { feelsC, airC, rh, fanOn, parts: { outdoorC, buildingC, peopleC, fanC, activityC, calibrationC } }
                                            // opts: { active, params }

// planner.js
slotGrid(school) -> number[]                // slot start minutes
normalPlan(school), earlierPlan(school, { start }), shortDayPlan(school, { start, end }) -> Plan
planDay(school, weather, power, opts?) -> Plan & { stats: { iterations, costStart, costEnd, seed } }
                                            // opts: { seed = 1, params, iterations }
checkPlan(school, plan, power) -> { ok, violations: [{ code, lessonId, message }] }

// metrics.js
evaluatePlan(school, plan, weather, power, opts?) -> {
  hotStudentHours, severeStudentHours, degreeHours,     // degreeHours = student-hours × °C above limit
  lessonHoursScheduled, lessonHoursHeld, lessonHoursLost, keptPct,
  worstClass: { classId, hotHours }, byClass: { [classId]: { hotHours, heldHours } },
  peakFeelsC, movedLessons,
  cells: [{ lessonId, classId, roomId, start, held, feelsC, hot }]
}

// explain.js
explainMoves(school, plan, weather, power) -> [{ lessonId, moved, headline, reason, before, after }]
   // before/after: { start, roomId, feelsC }. Must also say so when a lesson is still hot, or got hotter.

// validate.js
validateSchool(obj) -> { ok, errors: [{ path, message }], warnings: [...] }
validateWeather(obj) -> same
// weather.js
weatherFromHighLow({ highC, lowC, humidityPct, date, latDeg, lonDeg?, utcOffsetH? }) -> Weather  // observed:false
sunTimes({ date, latDeg, lonDeg, utcOffsetH }) -> { sunrise, sunset }
```

## Hard constraints (checkPlan codes)

`room-clash`, `teacher-clash`, `class-clash`, `capacity`, `power` (a needsPower lesson in a room without
power, or during the outage), `kind`, `fixed-moved`, `off-grid`, `outside-day`, `run-too-long`, `gap-too-long`, `missing`.

`planDay` must always return a plan with no violations when the normal timetable has none under the same
power state. When a needsPower lesson has no feasible place, it is marked `held:false` and explained; it is
never silently dropped. Lesson hours outrank heat: planDay never drops a lesson to improve the heat score.

## Data modules

```js
// app/data/index.js
export const SCHOOLS   // [{ id, label, school }]
export const WEATHERS  // [{ id, label, weather }], observed Dhaka days (NOAA) + one mild day
export const DEFAULTS  // { schoolId, mildWeatherId, heatWeatherId, power: { outage:true, start, end } }
```
