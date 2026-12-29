# How ShadeBell works out heat, and how it plans

This page covers the heat model, every number in it, the planner, and what neither can tell you.
Codes such as R1 and G1 refer to the sources in [RESEARCH.md](RESEARCH.md). "Assumption" means we
chose the value and have no direct source for it.

## 1. Feels-like temperature

"Feels like" is the US National Weather Service heat index (H1), computed in °F as published.

1. Simple formula: `HI = 0.5 × (T + 61 + 1.2 × (T − 68) + 0.094 × RH)`, then averaged with `T`.
2. If that average is 80 °F or more, the Rothfusz regression is used instead.
3. If RH is under 13% and T is 80–112 °F, subtract `((13 − RH) / 4) × √((17 − |T − 95|) / 17)`.
4. If RH is over 85% and T is 80–87 °F, add `((RH − 85) / 10) × ((87 − T) / 5)`.

Relative humidity comes from air temperature and dew point:
`RH = 100 × e(dew) / e(T)`, with `e(x) = 6.1094 × exp(17.625 x / (243.04 + x))` (Magnus formula).

The tests compare the result with 21 values from the NWS chart; all are within 1 °F. The NWS method
has a small step where it changes formula near 80 °F. That is well below the heat limit, so it does
not affect plans on hot days.

## 2. Room air temperature

Each room drifts towards a target temperature. Light buildings get there quickly and heavy ones slowly.

```
target(t) = outdoor(t) + baseC + roofGainC × sun(t) × sunFactor × (1 − shade)
dT/dt     = (target − T) / tauH
```

- `outdoor(t)` joins the hourly readings with straight lines, every 15 minutes.
- `sun(t)` is the sun's height as a share of its midday height, worked out from sunrise and sunset. It is 0 at night.
- `sunFactor` is 1 for a clear sky and lower for cloud.
- The same day is repeated until midnight matches midnight, so the model assumes yesterday was like today.
- Outdoors there is no lag.

A lesson uses the average air temperature and dew point over its length.

### Room types

| Type | roofGainC (°C) | tauH (hours) | baseC (°C) | Basis |
|---|---|---|---|---|
| `metal-roof` | 3 | 0.5 | 0 | Assumption, informed by R1 and R3 (range 2 to 5 °C; 0.25 to 1 h) |
| `concrete-top-floor` | 3 | 4 | 0 | Assumption, set so an empty room is close to outdoors around 14:00 (R5) |
| `concrete-ground-floor` | 0.5 | 6 | 0 | Assumption, set so the room is 1 to 4 °C below outdoors in early afternoon (R1, R4). No source gives a lag; range 2 to 8 h |
| `thatch-or-insulated` | 1 | 1.5 | 0 | Assumption, close to a metal roof with a ceiling (R1) |
| `outdoor-shade` | 1 | 0 | 0 | Assumption |

The gain is for an empty, unshaded room. Body heat is added separately, so the *total* is what should
match rooms measured in use. A test checks this on a 37 °C day: an occupied metal-roof room averages
2 to 4 °C above outdoors and never exceeds 6 °C, and an occupied concrete ground floor is 1 to 4 °C
below outdoors from 12:00 to 14:00.

## 3. People, fans, activity and your thermometer

```
people °C = min(peopleMaxC, childSensibleW × children / conductance)
conductance = capacity × (airChanges × volumePerPlace × 0.33 + surfaceWPerKPerPlace)
```

| Parameter (`MODEL_PARAMS`) | Value | Basis |
|---|---|---|
| `childSensibleW` | 57 W per child | G1; range 32 to 60 W for primary, 60 to 75 W for secondary (G2) |
| `volumePerPlaceM3` | 3 m³ per place | Assumption: about 1 m² of floor per place, 3 m high |
| `airHeatWhPerM3K` | 0.33 Wh/(m³·°C) | Physical property of air |
| `airChangesPerH` | low 4, medium 10, high 20 | Assumption: closed, partly open and wide-open windows |
| `surfaceWPerKPerPlace` | 20 W/°C per place | Assumption: heat taken up by walls, floor and roof |
| `peopleMaxC` | 4 °C | Assumption: a cap so that odd inputs cannot run away |
| `moistureGPerChildH` | 0 g/h | Off by default. 42 W of latent heat (G1) is about 62 g/h |
| `dewPerGramM3` | 0.8 °C per g/m³ | Approximate slope near a 25 °C dew point; used only if moisture is on |
| `moistureMaxC` | 1.5 °C | Assumption: cap on the dew point rise |
| `fanMaxC` | 1.5 °C off feels-like | Assumption, kept small because the heat index already includes light wind (H4) |
| `fanFullBelowC` | 35 °C air | Assumption (F1, F2, F3 disagree) |
| `fanZeroAtC` | 38 °C air | Assumption, stricter than F1; F2 would say 35 °C |
| `activityC` | 3 °C added to feels-like | Assumption, for lessons with physical activity |

- A room at its full capacity warms by about 2.4 °C with low, 1.9 °C with medium and 1.4 °C with high ventilation. Outdoors, people add nothing.
- A fan needs a fan, a power supply, and no power cut at any point in the lesson.
- `calibrationC` is added to the room's air temperature. Measure an empty room and enter the difference.
- Indoor air is assumed to hold the same moisture as outdoor air.

`parts` lists how much each factor adds to feels-like, in the order outdoor air, building,
calibration, people, fan, activity. The parts always add up to the total. Because the heat index is
curved, 1 °C of warmer air can add 2 °C or more to feels-like.

Any value can be changed for one call with `params`, for example
`{ fanMaxC: 0, roomTypes: { "metal-roof": { roofGainC: 5 } } }`.

## 4. What is counted

- **Hot student-hours:** children × hours in lessons at or above `hotLimitC` (39.4 °C, the NWS "Danger" band).
- **Degree-hours:** the same, multiplied by the °C above the limit. This shows how bad it is, not only whether a line was crossed.
- **Lost lessons:** lessons marked `held: false`, and any lesson that needs power but would not have it. Every plan is scored this way, so the comparison is fair.

## 5. The baseline plans

- **Earlier start:** the whole day moves so that the first lesson begins at the chosen time.
- **Short day:** the same, and lessons that would end after the closing time are lost.

If the move is not a whole number of periods, the bells no longer fall on the usual grid. The plan
then carries `gridOffsetMin`, and `checkPlan` measures the grid from there. A lesson with a fixed time
that is moved along with the day is still reported as `fixed-moved`, because that is a real cost.

## 6. The planner

It chooses a start time and a room for every lesson. The priorities, in strict order:

1. Break no hard rule.
2. Hold every lesson that can be held.
3. Fewest hot student-hours.
4. Then the lowest total of these smaller costs:

| Cost (`PLANNER_WEIGHTS`) | Value | In plain words |
|---|---|---|
| Degree-hours | 1 each | Less severe heat |
| `classHotSquared` | 2 × (hot hours)² per class | Spread the heat between classes |
| `worstClassHot` | 10 per hot hour of the worst-off class | Do not leave one class with the worst of it |
| `timeChangeC` | 1 °C × the class's student-hours | A new time must be worth at least 1 °C to that class |
| `roomChangeC` | 0.5 °C × the class's student-hours | A new room must be worth at least 0.5 °C |
| `earlierFirst`, `laterLast` | 1.5 per slot | Do not start earlier or finish later than useful |
| `extraFree` | 1.5 per slot | Keep the day compact |
| `cancelledWait` | 500 per slot | Avoid long waits around a cancelled lesson |

All values in this table are our choices.

How it searches:

1. Start from the normal timetable, taking out lessons that have lost their power.
2. Find a place for those lessons, moving up to a few others out of the way if needed.
3. Improve by simulated annealing: many small random changes, some of which are allowed to make things worse for a while. Changes are moving a lesson, swapping rooms, swapping two lessons, passing clashes back and forth between two times, and sliding a whole class.
4. Tidy up by trying every single change, including putting each lesson and each class back where it was.

The best plan seen is always kept and the normal timetable is the first one considered. So with the
same lessons held, the result cannot have more hot student-hours than normal. If the planner rescues a
lesson that a power cut would have cancelled, that extra lesson may itself be hot and the total may rise.
The random numbers come from `seed`, so the same input always gives the same plan.

A cancelled lesson keeps its normal place in the plan, and that place does not count as a free slot.

### How good are the plans?

- On 60 tiny random schools (4 to 9 lessons), it matched an exhaustive search every time, on lessons held and hot student-hours.
- Full-size schools are too big for an exhaustive search. On random schools with 8 classes, 6 lessons each and 10 rooms, different seeds usually agree. The average is about 0.3% above the best plan we have found, and the worst was about 5%, which is one or two extra hot lessons.
- Such a school takes about 0.25 to 0.3 seconds in Node 22 on our test machine, and up to about 0.45.

## 7. How much the answer depends on the assumptions

Built-in city school, 30 April 2024 weather, power cut 12:00–14:00. Each cell is hot student-hours / degree-hours.
The normal timetable loses two lessons to the power cut and ShadeBell holds all of them.

| Change to the model | Normal | ShadeBell |
|---|---|---|
| None | 1409 / 10765 | 1053 / 3180 |
| Metal roof gain 2 °C | 1409 / 10214 | 1053 / 3102 |
| Metal roof gain 5 °C | 1409 / 11834 | 1053 / 3064 |
| Ground floor lag 2 h | 1409 / 11437 | 1043 / 4273 |
| Ground floor lag 8 h | 1409 / 10695 | 1143 / 3110 |
| Fan benefit gone by 35 °C, full to 32 °C | 1409 / 11168 | 1084 / 3574 |
| No fan benefit | 1409 / 11377 | 1440 / 4568 |
| 32 W per child | 1409 / 9443 | 884 / 2383 |
| Body moisture on (62 g/h) | 1409 / 13709 | 1361 / 5098 |

**Read this before quoting a result.** On the most humid day, many early lessons sit within 1 °C of the
limit. Small changes to the model push them over it, and most or all of the gain in hot student-hours
disappears. With no fan benefit, ShadeBell's figure is even above normal, because it holds two more
lessons. The cut in degree-hours stays large, at 60 to 75%, in every row. Quote both numbers.

## 8. What it cannot tell you

- **Whether a room is safe.** The heat index is based on adults walking in shade. Children can be at more risk (L3). A lesson just under the limit is not a safe lesson.
- **The real temperature of your rooms.** The room values are assumptions. Take thermometer readings and use `calibrationC`.
- **Heat radiating from a hot metal roof.** This is left out, so metal-roof rooms are probably worse than shown.
- **Stuffy air.** Moisture from breath and sweat is off by default, so crowded, closed rooms are probably worse than shown.
- **Direct sun and rain outdoors.** Shade is a single number for the whole day. The planner may use an outdoor place for an ordinary lesson if it is large enough.
- **What yesterday was like.** Heavy buildings remember; the model assumes a run of identical days.
- **The cost of an early start.** Sleep, travel, meals and staff care duties are not counted. The planner will use the earliest slot on hot days if the settings allow it, so set `earliestStart` to a time people can manage.
- **Whether teachers and rooms are really free.** It knows only what is in the timetable.
- **When to close.** On extreme days every place may be too hot. The explanations say so. Follow official and medical advice.
