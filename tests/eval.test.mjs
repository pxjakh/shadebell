// Checks that eval/results.json, RESULTS.md and the charts are what the current code produces.
// If one of these fails after an engine or data change, run: npm run eval && node eval/export-png.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { charts } from "../eval/charts.mjs";
import { report } from "../eval/report.mjs";
import { QUICK, cutPct, evaluate, quantile, totals } from "../eval/run.mjs";
import { drawWorld, runTask, schoolOf } from "../eval/tasks.mjs";

const read = (path) => readFileSync(new URL(`../eval/${path}`, import.meta.url), "utf8");
const saved = JSON.parse(read("results.json"));
const STALE = "eval/results.json is out of date: run npm run eval";

test("the committed results come from a full run with no rule violations", () => {
  assert.equal(saved.mode, "full");
  assert.equal(saved.violations, 0);
  assert.equal(saved.sample[0].days.length, 35);
  assert.ok(saved.generated.schools >= 40);
});

test("quick mode gives the same cells as the committed full run", async () => {
  const quick = await evaluate(QUICK, { workers: 2 });
  for (const s of quick.sample) {
    const full = saved.sample.find((x) => x.schoolId === s.schoolId && x.cut === s.cut);
    for (const d of s.days) assert.deepEqual(d, full.days.find((x) => x.date === d.date), `${STALE} (${s.schoolId} ${d.date})`);
  }
  for (const c of quick.generated.cells) {
    assert.deepEqual(c, saved.generated.cells.find((x) => x.schoolId === c.schoolId && x.date === c.date), STALE);
  }
});

test("the same run gives the same answer on any number of threads", async () => {
  const tiny = { ...QUICK, dates: ["2024-04-29", "2024-04-30"], genSeeds: [1], replanDates: [], draws: 2, genDraws: 1 };
  assert.deepEqual(await evaluate(tiny, { workers: 0 }), await evaluate(tiny, { workers: 3 }));
});

test("headline totals are the sums of the daily cells", () => {
  for (const s of saved.sample) {
    const heat = s.days.filter((d) => d.plans.normal.hot > 0);
    for (const id of ["normal", "earlier", "short", "shadebell"]) {
      assert.deepEqual(totals(heat.map((d) => d.plans[id])), s.heatDays[id]);
      assert.deepEqual(totals(s.days.map((d) => d.plans[id])), s.allDays[id]);
    }
  }
});

test("RESULTS.md and the SVG charts match results.json", () => {
  assert.equal(read("RESULTS.md"), report(saved));
  for (const [name, svg] of Object.entries(charts(saved))) assert.equal(read(`charts/${name}`), svg);
});

test("a rescored plan with nothing changed scores as it did when planned", () => {
  const day = runTask({ kind: "day", schoolId: "village", date: "2024-04-29", cut: true });
  assert.deepEqual(runTask({ kind: "rescore", schoolId: "village", date: "2024-04-29", actualCut: true, assignments: day.assignments }), day.plans);
});

test("random worlds repeat for a seed, differ between seeds, and leave the school alone", () => {
  const school = schoolOf("city");
  assert.deepEqual(drawWorld(school, 5, 1), drawWorld(school, 5, 1));
  assert.notDeepEqual(drawWorld(school, 5, 1).params, drawWorld(school, 6, 1).params);
  assert.ok(school.rooms.every((r) => r.calibrationC === 0));
});

test("small statistics helpers", () => {
  assert.equal(quantile([4, 1, 3, 2], 0.5), 2.5);
  assert.equal(quantile([], 0.5), null);
  assert.equal(cutPct(200, 50), 75);
  assert.equal(cutPct(100, 120), -20);
  assert.equal(cutPct(0, 0), null);
});
