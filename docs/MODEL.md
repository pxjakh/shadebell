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
| `modelErrorC` | 1.5 °C | Assumption: the typical error (standard deviation) of feels-like. Only the planner uses it; it never changes a temperature or a score (section 6) |

- A room at its full capacity warms by about 2.4 °C with low, 1.9 °C with medium and 1.4 °C with high ventilation. Outdoors, people add nothing.
- A fan needs a fan, a power supply, and no power cut at any point in the lesson.
- `calibrationC` is added to the room's air temperature. Measure an empty room and enter the difference.
- Indoor air is assumed to hold the same moisture as outdoor air.

`parts` lists how much each factor adds to feels-like, in the order outdoor air, building,
calibration, people, fan, activity. The parts always add up to the total. Because the heat index is
curved, 1 °C of warmer air can add 2 °C or more to feels-like.

Feels-like is rounded to 0.001 °C. JavaScript engines disagree in the last digits of functions such as
`exp` and `cos`, and without rounding that was enough to give different plans in different browsers.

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
4. Then the lowest total of these smaller costs. The second one allows for the model being wrong.

| Cost (`PLANNER_WEIGHTS`) | Value | In plain words |
|---|---|---|
| Degree-hours | 1 each | Less severe heat |
| `chanceHot` | 10 × student-hours × chance of being hot | Stay well clear of the limit, not just under it |
| `classHotSquared` | 2 × (expected hot hours)² per class | Spread the heat between classes |
| `worstClassHot` | 10 per expected hot hour of the worst-off class | Do not leave one class with the worst of it |
| `timeChangeC` | 1 °C × the class's student-hours | A new time must be worth at least 1 °C to that class |
| `roomChangeC` | 0.5 °C × the class's student-hours | A new room must be worth at least 0.5 °C |
| `earlierFirst`, `laterLast` | 1.5 per slot | Do not start earlier or finish later than useful |
| `extraFree` | 1.5 per slot | Keep the day compact |
| `cancelledWait` | 500 per slot | Avoid long waits around a cancelled lesson |

All values in this table are our choices.

### Allowing for the model being wrong

A lesson the model puts at 39.3 °C is not "safe" at a limit of 39.4 °C. The planner treats each
feels-like value as uncertain:

`chance of being hot = 1 / (1 + e^(−(feelsC − hotLimitC) / s))`, with `s = modelErrorC × √3 / π`

At 1.5 °C of error, a lesson 1 °C under the limit has a 23% chance of being hot, and one 3 °C under has 3%.
Priority 3 still comes first, so this never adds a hot student-hour as scored by the model (apart from
the small differences between searches described below). It chooses between plans that look equally good.
Set `params: { modelErrorC: 0 }` to turn it off, or a larger value to be more careful.

If the normal timetable has no hot lesson at all that day, this step is skipped. Then only a power cut
moves anything. The price is that a day just under the limit gets no protection.

**How we chose it.** We compared three designs, using the "every value wrong" test in
[eval/RESULTS.md](../eval/RESULTS.md). To avoid tuning on the test, we chose on 15 heat days (every
second one) with 60 random worlds, and report below on the other 15 days with 200 other worlds. Percentages are
cuts in hot student-hours against the normal timetable, city school / village school.

| Design (choosing days) | Model right | Model wrong, median | Model wrong, 5th percentile | Lessons moved |
|---|---|---|---|---|
| No allowance (before) | 80 / 64% | 37 / 38% | 22 / 26% | 58 / 67% |
| Margin: plan for a limit 1 °C lower | 71 / 57% | 48 / 44% | 30 / 31% | 65 / 70% |
| Margin: 2 °C lower | 71 / 53% | 53 / 46% | 35 / 36% | 70 / 73% |
| Margin: 3 °C lower | 70 / 55% | 53 / 46% | 37 / 39% | 71 / 74% |
| Expected hot hours replace priority 3 (error 1.5 °C, price 20) | 77 / 60% | 57 / 49% | 38 / 39% | 72 / 76% |
| **Priority 3 kept, chance added below it (error 1.5 °C, price 10)** | **80 / 64%** | **56 / 48%** | **38 / 40%** | **70 / 74%** |
| The same with price 20 | 80 / 64% | 56 / 48% | 39 / 40% | 74 / 76% |

Margins gave up hot hours that the model says can be avoided and gained less. The chosen design keeps the full
result when the model is right. A price of 20 gained almost nothing more and moved more lessons.
Errors of 1, 1.5 and 2 °C gave similar results.

**Result on the held-out days:**

| Hot student-hours against normal | Model right | All values wrong: median (5th percentile) | and rooms off by 1 °C | and rooms off by 2 °C | Lessons moved |
|---|---|---|---|---|---|
| City, before | 81% | 47% (23%) | 45% (21%) | 38% (18%) | 54% |
| City, now | 81% | 67% (40%) | 60% (35%) | 51% (25%) | 67% |
| Village, before | 71% | 50% (33%) | 46% (28%) | 42% (20%) | 64% |
| Village, now | 70% | 57% (42%) | 53% (35%) | 49% (26%) | 71% |
| 20 generated schools, before | 84% | 50% (24%) | 46% (20%) | 41% (17%) | 63% |
| 20 generated schools, now | 84% | 68% (37%) | 61% (31%) | 52% (22%) | 75% |

The generated schools use three of the held-out days and 40 worlds; the figures are averages over schools.
Held-out days lie between the choosing days in the same heatwave, so this is not a test on a new season.
30 April, the hottest-feeling day, was a choosing day. The cost is more change: 7 to 13 more lessons in every 100 are moved.

How it searches:

1. Start from the normal timetable, taking out lessons that have lost their power.
2. Find a place for those lessons, moving up to a few others out of the way if needed.
3. Improve by simulated annealing: many small random changes, some of which are allowed to make things worse for a while. Changes are moving a lesson, swapping rooms, swapping two lessons, passing clashes back and forth between two times, and sliding a whole class.
4. Tidy up by trying every single change, including putting each lesson and each class back where it was.

The best plan seen is always kept and the normal timetable is the first one considered. So with the
same lessons held, the result cannot have more hot student-hours than normal. If the planner rescues a
lesson that a power cut would have cancelled, that extra lesson may itself be hot and the total may rise.
The random numbers come from `seed`, so the same input always gives the same plan. This also holds
between JavaScript engines: we ran 140 cases (5 schools, 7 days, with and without a power cut, 2 seeds) in
Node 22 and Chromium 159, and every plan, score and explanation was identical. Before the rounding
described in section 3, 53 of the 140 plans differed. After the planner was made faster we compared 60 more
cases, 12 of them with 144 to 336 lessons, and all were identical.

A cancelled lesson keeps its normal place in the plan, and that place does not count as a free slot. Its explanation names the first thing in the way:
no room of the right kind, no room big enough, no electricity there, a fixed time, the power cut, or no free time that keeps to the rules.

### How good are the plans?

- On 60 tiny random schools (4 to 9 lessons), it matched an exhaustive search every time, on lessons held and hot student-hours.
- Full-size schools are too big for an exhaustive search. We used random schools with 8 classes, 6 lessons each and 10 rooms, on a very hot day. Single runs averaged 0.6 to 0.8% more hot student-hours than the best plan we found for the same school, and the worst was 7% more, which is a few hot lessons at most. About three runs in four reached the best.
- Such a school takes about 0.1 seconds in Node 22 on our test machine. Schools of 104, 164, 236 and 344 lessons take about 0.4, 0.5, 0.65 and 1.1 seconds; the slowest of 48 runs with about 340 lessons (16 schools, 3 days) took 1.6 seconds.
- Step 4 skips a change without trying it when the tables already show that it cannot lower the cost. This does not alter which changes are taken.
- Above 100 lessons, step 4 goes through all the changes once after each search instead of up to 12 times. On those 48 runs, hot student-hours came out 0.03% lower in total than with up to 12 rounds, and at worst 4% higher in one run.

## 7. How much the answer depends on the assumptions

Here the plan is made with the shipped values and then scored as if a changed value were the truth.
That is what would happen in a real school. (An earlier version of this table planned again with each changed
value, which made ShadeBell look better than it would be.)

Built-in city school, power cut 12:00–14:00. "Cut" means fewer than the normal timetable, over all 30 heat
days. The last two columns are for 30 April, the hottest-feeling day, normal → ShadeBell.

| The truth is | Cut in hot student-hours | Cut in degree-hours | 30 April, hot student-hours | 30 April, degree-hours |
|---|---|---|---|---|
| The shipped model | 80% | 89% | 1409 → 1053 | 10765 → 3124 (71%) |
| Metal roof gain 2 °C (default 3) | 79% | 88% | 1409 → 1053 | 10214 → 3124 (69%) |
| Metal roof gain 5 °C (default 3) | 81% | 92% | 1409 → 1053 | 11834 → 3124 (74%) |
| Top floor gain 1 °C (default 3) | 80% | 90% | 1409 → 1025 | 10128 → 2916 (71%) |
| Top floor gain 5 °C (default 3) | 77% | 89% | 1409 → 1205 | 11430 → 3392 (70%) |
| Ground floor lag 2 h (default 6) | 53% | 77% | 1409 → 1080 | 11437 → 4656 (59%) |
| Ground floor lag 8 h (default 6) | 77% | 89% | 1409 → 1235 | 10695 → 3105 (71%) |
| Ground floor 2 °C warmer all day | 46% | 74% | 1409 → 1259 | 11467 → 5561 (52%) |
| Outdoor shade gain 4 °C (default 1) | 79% | 89% | 1409 → 1053 | 10857 → 3207 (70%) |
| Body heat 32 W per child (default 57) | 81% | 90% | 1409 → 959 | 9443 → 2362 (75%) |
| Body heat 75 W per child (default 57) | 71% | 89% | 1409 → 1353 | 11728 → 3875 (67%) |
| Breath and sweat moisture on, 62 g/h (default 0) | 63% | 86% | 1409 → 1440 | 13709 → 5237 (62%) |
| Half the air changes | 71% | 88% | 1409 → 1353 | 11369 → 3733 (67%) |
| Double the air changes | 81% | 90% | 1409 → 992 | 10033 → 2605 (74%) |
| Walls take up 10 W/°C per place (default 20) | 69% | 89% | 1409 → 1353 | 12326 → 4153 (66%) |
| Walls take up 30 W/°C per place (default 20) | 80% | 89% | 1409 → 992 | 10007 → 2722 (73%) |
| Fans give no benefit (default 1.5 °C) | 64% | 84% | 1409 → 1440 | 11377 → 4684 (59%) |
| Fans give 3 °C (default 1.5 °C) | 84% | 91% | 1358 → 805 | 10175 → 2205 (78%) |
| Fan benefit gone by 35 °C, full to 32 °C (default 38 and 35) | 76% | 88% | 1409 → 1143 | 11167 → 3649 (67%) |
| Physical activity adds 0 °C (default 3) | 82% | 92% | 1409 → 1053 | 10407 → 2767 (73%) |
| Physical activity adds 6 °C (default 3) | 76% | 85% | 1409 → 1053 | 11123 → 3482 (69%) |

**Read this before quoting a result.**

- Over all heat days, the cut in hot student-hours is between 46% and 84% in these rows, and the cut in degree-hours is between 74% and 92%.
- On 30 April, the cut in hot student-hours is at best 41%. It disappears in two rows, where ShadeBell has *more* than normal, because it also holds two lessons that the power cut would have cancelled.
- On 30 April, the cut in degree-hours is between 52% and 78%.
- A warmer ground floor hurts most, because the planner relies on those rooms. Measure them first.

These rows change one value at a time. The harder test, with every value wrong at once, is in section 6 and
in [eval/RESULTS.md](../eval/RESULTS.md).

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
