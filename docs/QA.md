# Testing ShadeBell

Checked 29 December 2026 with Node and Chromium on Linux. **Firefox, Safari, real phones and real screen readers were not tested.**

```
npm test                                   # includes the QA tests; no browser, nothing to install
QA_SCALE=12 node --test tests/qa-plans.test.mjs    # twelve times as many schools
PLAYWRIGHT=<folder> AXE=<axe.min.js> node tests/qa-browser.mjs   # optional, needs Playwright
```

## What was tested

| Area | Result |
|---|---|
| Plans, checked by a second rule checker written only from the contract | No broken rule in 1,202 plans (1,080 awkward schools, 120 generated, 2 samples) over many days and power cuts. The two checkers agreed on 18,000 deliberately altered plans |
| Extreme schools (one lesson, all fixed, no power, class too big, everyone in one room) | No crash. One wrong explanation, below |
| Damaged or hostile files, names and form values | Refused with a message, or shown as plain text. No script ran |
| Damaged, full or blocked browser storage | Opens, with a message, after one fix |
| 150 rapid clicks during planning, then a comparison with a fresh page | Identical |
| 70 random edits, then undo | Works; undo keeps the last 60 changes |
| Print, A4 and Letter | One page for each of 8 classes, for three plans |
| Offline reload, service worker update, `/shadebell/` subpath, single file from `file://` | Work |
| Replanning the sample school in the browser | 0.3 to 0.8 s including drawing, on a busy 4-core machine |
| Widths 320, 360, 768, 1366, 1920; 200% and 400% zoom | No sideways page scrolling. The board and tables scroll inside their own box |
| axe-core 4.14.1, 38 scans over 16 states | 0 violations after fixes |
| Keyboard only, reduced motion, forced colours, simulated colour blindness | Work after fixes. Heat steps also differ in lightness, and hot lessons have a corner mark |
| Console | No errors or warnings in normal use |
| The 5 external links | All open and support the text beside them (read through a web tool, partly from stored copies) |

## Defects found and fixed

**High**
- A damaged saved school (`"school": 0`) stopped the app from opening at all.
- Labels under "School day and limits" were pale green on white (contrast 1.28 to 1).
- A timetable typed in with clashes could give a ShadeBell plan that still had clashes, with no warning beside it. What changes and Print now say so.
- Text promised too much: "The heat is fine", "nothing needs to change", "can stay open". It now says only what the estimate shows.

**Medium**
- Keyboard focus was lost after adding or removing a row, changing a lesson time, choosing a day, or pressing Move lessons lower on the page.
- With forced colours, the power switch did not show on or off, and buttons had no edges.
- Very long names made the page scroll sideways.
- "The normal timetable already works" could appear when lessons were hot but could not be moved.
- "The power cut stops…" could appear with no power cut, in a school without electricity.
- The page did not say that lessons only near the limit may also move.

**Low**
- Heading order, an unnamed table column, a preview that could not be scrolled by keyboard, and lesson names that voice control could not match.
- At high zoom the top bar took half of the view. It now scrolls away.
- "By class" cut subjects to two or three letters on wide screens.
- "Found null" for an empty box, and "1 lessons".

## Known gaps

- **Big schools are slow, and the page freezes while planning.** In Node: 104 lessons 0.8 s, 164 lessons 1.9 s, 236 lessons 3.7 s, 344 lessons 8 s. In the browser, 600 lessons took 15 to 19 s for each change. The page now says it is working. A web worker would remove the freeze.
- If a class is too big for every room, its powered lesson is cancelled with the reason "does not fit in the shortened school day", which is wrong. A test marked `todo` shows it.
- Whole degrees are shown, so 39.3 and 39.4 both read 39°, but only the second is marked hot. The lesson details give the decimal.
- The thermometer reading box, Copy text and Clear correction were read in the code but not exercised.
- Some file messages name places as `rooms[0]`.
- No teacher, student or disabled user has tried the app. An axe pass is not proof that it is accessible.
- The heat numbers are estimates. These tests check the software, not real room temperatures.
