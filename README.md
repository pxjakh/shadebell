# ShadeBell

**Move the lesson, not the learning.**

ShadeBell is an offline timetable planner for schools without air conditioning. On a dangerously hot day it moves lessons to cooler rooms and hours, so the choice is not only "teach in the heat" or "send everyone home".

UniHacks Youth, Climate Action track. Entrant: Palash Jakhotia.

![The sample school on 29 April 2024 after ShadeBell moves its lessons](demo/screenshot-2-after.png)

## Try it

**No install:** download [`dist/shadebell.html`](dist/shadebell.html) and double-click it. It is one file, needs no internet, and fits on a USB stick.

**From source**, with Node 18 or newer and nothing to install:

```
make start        # or: npm start
```

Then open the address it prints. Without Node: `python3 -m http.server 8080 --bind 127.0.0.1 --directory app`.

**A one-minute tour**

1. It opens on a real 40 °C day in Dhaka with a made-up school. 41 of 48 lessons are too hot.
2. Press **Move lessons**. Every lesson is kept and 18 are too hot.
3. Turn on **Power cut**, then compare **Normal timetable**, **Start earlier**, **Short day** and **ShadeBell plan**.
4. Select any lesson to see what makes it hot. Scroll down for the reason behind each move.
5. Press **Mild day** with the power on. ShadeBell moves nothing.

## The problem

UNICEF counts [at least 242 million students](https://www.unicef.org/press-releases/nearly-quarter-billion-childrens-schooling-was-disrupted-climate-crises-2024-unicef) whose schooling was disrupted by climate events in 2024. In Bangladesh that April, heat closed schools for [33 million children](https://www.savethechildren.org.uk/news/media-centre/press-releases/bangladesh-extreme-heat-closes-all-schools). When primary schools reopened, single-shift schools were cut to [08:00 to 11:30](https://www.tbsnews.net/bangladesh/education/primary-schools-reopen-sunday-heatwave-guidelines-issued-837511).

A tin-roofed classroom and a shaded ground-floor room in the same school can feel very different at the same hour. Moving classes to cooler rooms is [existing advice](https://www.cps.edu/globalassets/cps-pages/services-and-supports/school-facilities/facilities-standards/heatprotocol.pdf). Working out who goes where, without double-booking a room or teacher, is the hard part. ShadeBell does that part.

**Who it is for:** head teachers of schools with no air conditioning and some spare rooms or lesson times.

## How it works

1. **Estimate each room.** Hourly temperature and humidity, plus roof type, shade, crowding, fans and thermal lag, give a feels-like temperature for every room and hour. It uses the US National Weather Service [heat index](https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml).
2. **Search for a better day.** The planner tries many timetables. It never adds a clash, keeps fixed lessons at their time, and keeps computer lessons out of a power cut.
3. **Lessons first, then heat.** It never drops a lesson to improve the heat score, and it allows for its own heat estimates being wrong.
4. **Explain and print.** Each move has a reason. The new day prints for the noticeboard or copies as a short text.

You can enter your own rooms, classes, timetable and tomorrow's radio forecast. A thermometer reading corrects a room's estimate. Everything stays on the device.

## Does it help?

**These results are simulated:** a made-up city school on 30 real heat days in Dhaka (April and May 2024), with a power cut from 12:00 to 14:00.

| Plan | Too-hot student-hours per day | Lesson hours kept | Share of lesson time too hot |
|---|---|---|---|
| Normal timetable | 758 | 96% | 54% |
| Start at 06:45 | 499 | 100% | 34% |
| Short day, 08:00 to 11:30 | 258 | 50% | 35% |
| **ShadeBell** | **153** | **100%** | **10%** |

"Too hot" means a lesson that feels like 39.4 °C or more, the start of the NWS "Danger" band.

**Read these before trusting that table:**

- If every number in the heat model is wrong at once, the typical cut against the normal timetable is 62%, not 80%.
- On 30 April, the hottest-feeling day, the cut was only 25%, and the short day had fewer too-hot hours by cancelling half the lessons.
- ShadeBell moves 69% of lessons on heat days, and some lessons in cooler rooms get hotter to help others.

Full tables, 60 more generated schools and every case where ShadeBell loses: [eval/RESULTS.md](eval/RESULTS.md).

## Limits

- The numbers are model estimates. They have not been checked in a real classroom, and they are not medical advice.
- 39.4 °C is based on adults. It is not a safe line for children.
- The heat index leaves out heat radiated by a hot metal roof, so those rooms are probably worse than shown.
- Schools with two shifts and no spare rooms have little to move.
- Early starts affect sleep, travel and meals. ShadeBell does not count that.
- Some days no room is cool enough. Follow official advice on closing.

## Check it yourself

```
make test         # 100+ tests, about 20 seconds
make eval         # reruns the comparison, about a minute
make build        # rebuilds the weather data and dist/shadebell.html
```

| Folder | What is inside |
|---|---|
| `app/engine` | Heat index, room model, planner, scores, explanations |
| `app/data` | 35 observed Dhaka days and two made-up schools |
| `app/ui` | The interface |
| `eval` | The comparison and its results |
| `demo` | The demo video and the script that rebuilds it |
| `docs` | [Research](docs/RESEARCH.md), [model](docs/MODEL.md), [testing](docs/QA.md), [interfaces](docs/CONTRACTS.md) |

## Sources and credits

- **Weather:** NOAA [Integrated Surface Database](https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database), Hazrat Shahjalal International Airport, Dhaka (station 41922099999), 2024.
- **Heat index:** US National Weather Service, [equation](https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml) and [categories](https://www.weather.gov/ama/heatindex).
- **Building temperatures, occupant heat, fans, school closures:** every source is listed with what it says in [docs/RESEARCH.md](docs/RESEARCH.md).
- **Sample schools:** made up. No real school, teacher or child appears here.
- **Code libraries:** the app uses none. The demo video script uses Playwright, FFmpeg, NumPy and SciPy. The music is synthesised by `demo/music.py`.

MIT licence. See [LICENSE](LICENSE).
