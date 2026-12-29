#!/usr/bin/env node
// npm run eval               full run; writes eval/results.json, eval/RESULTS.md and eval/charts/*.svg
// npm run eval -- --quick    a small subset in a few seconds; writes nothing
//   --out <dir>              write to another folder     --workers <n>    default: number of CPU cores
import { mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { ALL_DAYS } from "../app/data/index.js";
import { charts } from "./charts.mjs";
import { report } from "./report.mjs";
import { EARLIER_START, PERTURBATIONS, PLAN_IDS, SHORT, CUT, WORLD_RANGES, runTask } from "./tasks.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));

export const FULL = {
  dates: ALL_DAYS.map((d) => d.date),
  cuts: [true, false],
  genSeeds: Array.from({ length: 60 }, (_, i) => i + 1),
  genDates: ["2024-04-20", "2024-04-25", "2024-04-29", "2024-04-30", "2024-05-09"],
  limits: [37.4, 38.4, 39.4, 40.4, 41.4],
  replanDates: ["2024-04-20", "2024-04-29", "2024-04-30"],
  draws: 200, genDraws: 20,
  plannerSeeds: 20,
};
export const QUICK = {
  dates: ["2024-04-20", "2024-04-29", "2024-04-30", "2024-05-06"],
  cuts: [true, false],
  genSeeds: [1, 2, 3, 4],
  genDates: ["2024-04-29", "2024-04-30"],
  limits: [38.4, 39.4],
  replanDates: ["2024-04-30"],
  draws: 6, genDraws: 2,
  plannerSeeds: 2,
};
const SAMPLE = ["city", "village"];
const WORLD_LEVELS = [
  { id: "params", label: "All model values wrong", roomSd: 0 },
  { id: "params+1", label: "All model values wrong, and each room off by about 1 °C", roomSd: 1 },
  { id: "params+2", label: "All model values wrong, and each room off by about 2 °C", roomSd: 2 },
];

// ---------------------------------------------------------------------------------------------
// Running tasks on worker threads. Results come back in task order, whatever order they finish in.

function pool(size) {
  if (size < 1) return { run: async (tasks) => tasks.map(runTask), close() {} };
  const workers = Array.from({ length: size }, () => new Worker(new URL("./worker.mjs", import.meta.url)));
  return {
    run: (tasks, onProgress) => new Promise((resolve, reject) => {
      const results = new Array(tasks.length);
      let next = 0, done = 0;
      if (!tasks.length) return resolve(results);
      const feed = (w) => { if (next < tasks.length) { w.postMessage({ index: next, task: tasks[next] }); next++; } };
      for (const w of workers) {
        w.removeAllListeners();
        w.on("error", reject);
        w.on("message", ({ index, result }) => {
          results[index] = result;
          onProgress?.(++done, tasks.length);
          if (done === tasks.length) resolve(results); else feed(w);
        });
        feed(w);
        feed(w); // one waiting, so that no worker stands idle
      }
    }),
    close: () => Promise.all(workers.map((w) => w.terminate())),
  };
}

// ---------------------------------------------------------------------------------------------
// Statistics

const r3 = (x) => (x === null ? null : Math.round(x * 1000) / 1000);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
export function quantile(xs, q) { // linear interpolation between order statistics
  const s = [...xs].sort((a, b) => a - b), k = (s.length - 1) * q, i = Math.floor(k);
  return s.length ? s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (k - i) : null;
}
const spread = (xs) => ({ min: r3(quantile(xs, 0)), p5: r3(quantile(xs, 0.05)), q1: r3(quantile(xs, 0.25)), median: r3(quantile(xs, 0.5)), q3: r3(quantile(xs, 0.75)), p95: r3(quantile(xs, 0.95)), max: r3(quantile(xs, 1)) });
/** Percent fewer than the baseline. Negative means more. null when the baseline is zero. */
export const cutPct = (base, mine) => (base > 0 ? (100 * (base - mine)) / base : null);

/** Totals of one plan over several cells. */
export function totals(list) {
  const t = {};
  for (const k of ["hot", "deg", "severe", "held", "sched", "students", "moved"]) t[k] = r3(sum(list.map((s) => s[k])));
  t.keptPct = r3((100 * t.held) / t.sched);
  t.hotSharePct = r3(t.students ? (100 * t.hot) / t.students : 0);
  t.movedPct = r3(sum(list.map((s) => s.movedPct * s.held)) / t.held);
  t.worstMean = r3(sum(list.map((s) => s.worst)) / list.length);
  t.worstMax = Math.max(...list.map((s) => s.worst));
  t.days = list.length;
  return t;
}
const totalsByPlan = (cells, ids = PLAN_IDS) => Object.fromEntries(ids.map((id) => [id, totals(cells.map((c) => c[id]))]));

/** How often ShadeBell wins, ties and loses against each baseline. */
function record(cells, key) {
  return Object.fromEntries(PLAN_IDS.slice(0, 3).map((b) => {
    const d = cells.map((c) => c[b][key] - c.shadebell[key]);
    return [b, {
      n: d.length, better: d.filter((x) => x > 1e-6).length, worse: d.filter((x) => x < -1e-6).length,
      tieZero: cells.filter((c) => Math.abs(c[b][key] - c.shadebell[key]) <= 1e-6 && c[b][key] === 0).length,
      tieHot: cells.filter((c) => Math.abs(c[b][key] - c.shadebell[key]) <= 1e-6 && c[b][key] > 0).length,
    }];
  }));
}

// ---------------------------------------------------------------------------------------------

export async function evaluate(plan, { workers = 4, log = () => {} } = {}) {
  const p = pool(workers);
  const run = async (name, tasks) => {
    let shown = 0;
    log(`${name}: ${tasks.length} runs`);
    return p.run(tasks, (d, n) => {
      const pct = Math.floor((4 * d) / n) * 25;
      if (pct > shown) { shown = pct; log(`${name}: ${pct}%`); }
    });
  };
  try {
    const out = {
      note: "Simulated: made-up schools on real recorded Dhaka weather. Not measurements of any real school.",
      definitions: {
        heatDay: "a day on which the normal timetable has at least one lesson at or above the hot limit",
        hot: "hot student-hours: children × hours in held lessons that feel at or above the limit (39.4 °C heat index)",
        deg: "degree-hours: the same, multiplied by the °C above the limit",
        severe: "student-hours at or above 46 °C (our own display line, not an official one)",
        worst: "hot hours of the class with the most, that day",
        moved: "held lessons whose time or room differs from the normal timetable",
        power: `cut = no power ${CUT.start / 60}:00 to ${CUT.end / 60}:00, known in advance`,
        earlierStart: EARLIER_START, short: SHORT,
      },
    };

    // A. Sample schools, every day
    const A = [];
    for (const schoolId of SAMPLE) for (const cut of plan.cuts) for (const date of plan.dates) A.push({ kind: "day", schoolId, date, cut, compact: true });
    const a = await run("A  sample schools", A);
    const find = (schoolId, cut, date) => a.find((x) => x.schoolId === schoolId && x.cut === cut && x.date === date);
    const PLANS5 = [...PLAN_IDS, "short-no-break"];
    out.sample = SAMPLE.flatMap((schoolId) => plan.cuts.map((cut) => {
      const days = a.filter((x) => x.schoolId === schoolId && x.cut === cut);
      const heat = days.filter((x) => x.plans.normal.hot > 0);
      return {
        schoolId, cut, fixedMovedByShiftingDay: days[0].fixedMoved,
        allDays: totalsByPlan(days.map((x) => x.plans), PLANS5),
        heatDays: totalsByPlan(heat.map((x) => x.plans), PLANS5),
        recordHot: record(heat.map((x) => x.plans), "hot"),
        recordDeg: record(heat.map((x) => x.plans), "deg"),
        days: days.map(({ date, plans, violations }) => ({ date, violations, plans })),
      };
    }));

    // B. Generated schools
    const B = plan.genSeeds.flatMap((s) => plan.genDates.map((date) => ({ kind: "day", schoolId: `gen-${s}`, date, cut: true })));
    const b = await run("B  generated schools", B);
    out.generated = {
      schools: plan.genSeeds.length, cut: true,
      byDate: plan.genDates.map((date) => {
        const rows = b.filter((x) => x.date === date), cells = rows.map((x) => x.plans);
        const cuts = (key) => Object.fromEntries(PLAN_IDS.slice(0, 3).map((id) => [id, spread(cells.map((c) => cutPct(c[id][key], c.shadebell[key])).filter((x) => x !== null))]));
        return {
          date, hot: Object.fromEntries(PLAN_IDS.map((id) => [id, spread(cells.map((c) => c[id].hot))])),
          deg: Object.fromEntries(PLAN_IDS.map((id) => [id, spread(cells.map((c) => c[id].deg))])),
          keptPct: Object.fromEntries(PLAN_IDS.map((id) => [id, r3((100 * sum(cells.map((c) => c[id].held))) / sum(cells.map((c) => c[id].sched)))])),
          movedPct: r3(sum(cells.map((c) => c.shadebell.movedPct * c.shadebell.held)) / sum(cells.map((c) => c.shadebell.held))),
          hotCut: cuts("hot"), degCut: cuts("deg"),
          recordHot: record(cells, "hot"), recordDeg: record(cells, "deg"),
        };
      }),
      worst: b.filter((x) => x.plans.normal.hot > 0)
        .map((x) => ({ schoolId: x.schoolId, date: x.date, normal: x.plans.normal, shadebell: x.plans.shadebell, hotCutPct: r3(cutPct(x.plans.normal.hot, x.plans.shadebell.hot)) }))
        .sort((x, y) => x.hotCutPct - y.hotCutPct || (x.schoolId < y.schoolId ? -1 : 1)).slice(0, 8),
      cells: b.map(({ schoolId, date, violations, plans }) => ({ schoolId, date, violations, plans })),
    };
    out.violations = sum([...a, ...b].map((x) => x.violations));
    out.normalTimetableBroken = [...a, ...b].filter((x) => !x.normalOk).length;

    // C1. The hot limit
    const limitTasks = plan.limits.filter((l) => l !== 39.4).flatMap((limitC) => SAMPLE.flatMap((schoolId) => plan.dates.map((date) => ({ kind: "limit", schoolId, date, cut: true, limitC }))));
    const lim = await run("C1 hot limit", limitTasks);
    const planned = (schoolId) => plan.dates.map((date) => find(schoolId, true, date));
    const moveLimit = plan.limits.flatMap((limitC) => SAMPLE.flatMap((schoolId) => planned(schoolId).map((d) => ({ kind: "rescore", schoolId, date: d.date, actualCut: true, limitC, assignments: d.assignments }))));
    const keepPlan = await run("C1 same plan, other limit", moveLimit);
    out.limit = plan.limits.flatMap((limitC) => SAMPLE.map((schoolId) => ({
      limitC, schoolId,
      plannedForIt: limitC === 39.4 ? totalsByPlan(planned(schoolId).map((d) => d.plans)) : totalsByPlan(lim.filter((_, i) => limitTasks[i].limitC === limitC && limitTasks[i].schoolId === schoolId)),
      plannedFor394: totalsByPlan(keepPlan.filter((_, i) => moveLimit[i].limitC === limitC && moveLimit[i].schoolId === schoolId)),
    })));

    // C2. One model value wrong at a time
    const wrongTasks = PERTURBATIONS.flatMap((q) => SAMPLE.flatMap((schoolId) => planned(schoolId).map((d) => ({ kind: "rescore", id: q.id, schoolId, date: d.date, actualCut: true, params: q.params, assignments: d.assignments }))));
    const wrong = await run("C2 one value wrong", wrongTasks);
    const againTasks = PERTURBATIONS.flatMap((q) => SAMPLE.flatMap((schoolId) => plan.replanDates.map((date) => ({ kind: "replan", id: q.id, schoolId, date, cut: true, params: q.params }))));
    const again = await run("C2 planned with the right value", againTasks);
    out.perturbed = PERTURBATIONS.flatMap(({ id, label }) => SAMPLE.map((schoolId) => {
      const mine = (tasks, results, ok = () => true) => results.filter((_, i) => tasks[i].id === id && tasks[i].schoolId === schoolId && ok(tasks[i].date));
      return {
        id, label, schoolId,
        allDays: totalsByPlan(mine(wrongTasks, wrong)),
        april30: totalsByPlan(mine(wrongTasks, wrong, (d) => d === "2024-04-30")),
        hottest: {
          dates: plan.replanDates,
          wrongModel: totalsByPlan(mine(wrongTasks, wrong, (d) => plan.replanDates.includes(d))),
          rightModel: totals(mine(againTasks, again)),
        },
      };
    }));

    // C3. Everything wrong at once
    const offTasks = SAMPLE.flatMap((schoolId) => planned(schoolId).filter((d) => d.plans.normal.hot > 0).map(({ date }) => ({ kind: "noAllowance", schoolId, date, cut: true })));
    const off = await run("C3 planner without its allowance for model error", offTasks);
    const heatPlans = (schoolId) => planned(schoolId).filter((d) => d.plans.normal.hot > 0).map(({ date, assignments }) => ({
      date, assignments, unguarded: off[offTasks.findIndex((t) => t.schoolId === schoolId && t.date === date)].assignments,
    }));
    const worldTasks = WORLD_LEVELS.flatMap((lv) => SAMPLE.flatMap((schoolId) => Array.from({ length: plan.draws }, (_, i) => ({ kind: "world", level: lv.id, schoolId, cut: true, draw: i + 1, roomSd: lv.roomSd, days: heatPlans(schoolId) }))));
    const worlds = await run("C3 everything wrong", worldTasks);
    const compare = (rows) => {
      const cells = rows.map((c) => Object.fromEntries(PLAN_IDS.map((id) => [id, { ...c[id], share: (100 * c[id].hot) / c[id].students }])));
      return {
        ...Object.fromEntries(["hot", "deg"].map((key) => [key, {
          cutPct: Object.fromEntries(PLAN_IDS.slice(0, 3).map((id) => [id, spread(cells.map((c) => cutPct(c[id][key], c.shadebell[key])).filter((x) => x !== null))])),
          record: record(cells, key),
        }])),
        // share of time hot: hot student-hours as a percentage of the student-hours each plan holds
        share: { pct: Object.fromEntries(PLAN_IDS.map((id) => [id, spread(cells.map((c) => c[id].share))])), record: record(cells, "share") },
      };
    };
    const total = (rows) => Object.fromEntries([...PLAN_IDS, "unguarded"].map((id) => [id, Object.fromEntries(["hot", "deg", "students"].map((k) => [k, sum(rows.map((r) => r[id][k]))]))]));
    out.worlds = {
      ranges: WORLD_RANGES, draws: plan.draws,
      sample: WORLD_LEVELS.flatMap((lv) => SAMPLE.map((schoolId) => {
        const picked = worlds.map((rows, i) => ({ rows, t: worldTasks[i] })).filter(({ t }) => t.level === lv.id && t.schoolId === schoolId);
        const on = (date) => picked.map(({ rows, t }) => rows[t.days.findIndex((d) => d.date === date)]);
        return {
          level: lv.id, label: lv.label, schoolId,
          heatDays: compare(picked.map(({ rows }) => total(rows))),
          "2024-04-29": compare(on("2024-04-29")), "2024-04-30": compare(on("2024-04-30")),
        };
      })),
    };
    out.allowance = SAMPLE.map((schoolId) => {
      const pick = (lv) => worlds.map((rows, i) => ({ rows, t: worldTasks[i] })).filter(({ t }) => t.level === lv && t.schoolId === schoolId).map(({ rows }) => total(rows));
      const vsNormal = (cells, id) => Object.fromEntries(["hot", "deg"].map((k) => [k, spread(cells.map((c) => cutPct(c.normal[k], c[id][k])))]));
      return {
        schoolId, modelRightWithout: totals(off.filter((_, i) => offTasks[i].schoolId === schoolId).map((x) => x.score)),
        worlds: WORLD_LEVELS.map(({ id }) => {
          const cells = pick(id);
          return { level: id, shipped: vsNormal(cells, "shadebell"), without: vsNormal(cells, "unguarded"), shippedFewerHot: cells.filter((c) => c.shadebell.hot < c.unguarded.hot).length, draws: cells.length };
        }),
      };
    });
    const genWorldDates = ["2024-04-29", "2024-04-30"];
    const genTasks = plan.genSeeds.flatMap((s) => Array.from({ length: plan.genDraws }, (_, i) => ({
      kind: "world", schoolId: `gen-${s}`, cut: true, draw: 1000 * s + i, roomSd: 1,
      days: genWorldDates.map((date) => b.find((x) => x.schoolId === `gen-${s}` && x.date === date)).map(({ date, assignments }) => ({ date, assignments })),
    })));
    const genWorlds = await run("C3 generated schools, everything wrong", genTasks);
    out.worlds.generated = genWorldDates.map((date, k) => ({ date, roomSd: 1, drawsPerSchool: plan.genDraws, ...compare(genWorlds.map((rows) => rows[k])) }));

    // C4. Wrong forecast, wrong power cut
    const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    const scen = [];
    for (const schoolId of SAMPLE) {
      for (const d of planned(schoolId)) {
        const y = find(schoolId, true, dayBefore(d.date));
        if (y) {
          scen.push({ id: "yesterday", kind: "rescore", schoolId, date: d.date, actualCut: true, assignments: y.assignments });
          scen.push({ id: "yesterday-perfect", kind: "rescore", schoolId, date: d.date, actualCut: true, assignments: d.assignments });
        }
      }
      if (plan.cuts.includes(false)) for (const date of plan.dates) {
        const noCut = find(schoolId, false, date), withCut = find(schoolId, true, date);
        scen.push({ id: "surprise-cut", kind: "rescore", schoolId, date, actualCut: true, assignments: noCut.assignments });
        scen.push({ id: "cut-never-came", kind: "rescore", schoolId, date, actualCut: false, assignments: withCut.assignments });
        scen.push({ id: "cut-at-another-time", kind: "rescore", schoolId, date, power: { outage: true, start: 600, end: 720 }, assignments: withCut.assignments });
      }
    }
    const sc = await run("C4 surprises", scen);
    out.surprises = [...new Set(scen.map((s) => s.id))].flatMap((id) => SAMPLE.map((schoolId) => {
      const cells = sc.filter((_, i) => scen[i].id === id && scen[i].schoolId === schoolId);
      return { id, schoolId, totals: totalsByPlan(cells), recordHot: record(cells, "hot") };
    }));

    // D. Ablations and planner seeds
    const abTasks = ["rooms", "times"].flatMap((mode) => SAMPLE.flatMap((schoolId) => plan.cuts.flatMap((cut) => plan.dates.map((date) => ({ kind: "ablation", mode, schoolId, cut, date })))));
    const ab = await run("D1 rooms only, times only", abTasks);
    out.ablation = SAMPLE.flatMap((schoolId) => plan.cuts.map((cut) => {
      const heat = (date) => find(schoolId, cut, date).plans.normal.hot > 0;
      const mode = (m, ok) => totals(ab.filter((_, i) => abTasks[i].mode === m && abTasks[i].schoolId === schoolId && abTasks[i].cut === cut && ok(abTasks[i].date)));
      const full = (id, ok) => totals(a.filter((x) => x.schoolId === schoolId && x.cut === cut && ok(x.date)).map((x) => x.plans[id]));
      const block = (ok) => ({ normal: full("normal", ok), rooms: mode("rooms", ok), times: mode("times", ok), full: full("shadebell", ok) });
      return { schoolId, cut, heatDays: block(heat), april30: block((d) => d === "2024-04-30") };
    }));
    const seedTasks = SAMPLE.flatMap((schoolId) => plan.replanDates.flatMap((date) => Array.from({ length: plan.plannerSeeds }, (_, i) => ({ kind: "seed", schoolId, date, cut: true, seed: i + 1 }))));
    const seeds = await run("D2 planner seeds", seedTasks);
    out.seeds = SAMPLE.flatMap((schoolId) => plan.replanDates.map((date) => {
      const s = seeds.filter((_, i) => seedTasks[i].schoolId === schoolId && seedTasks[i].date === date);
      return { schoolId, date, seeds: s.length, hot: spread(s.map((x) => x.hot)), deg: spread(s.map((x) => x.deg)), held: spread(s.map((x) => x.held)) };
    }));
    return out;
  } finally {
    await p.close();
  }
}

/** Indented, but with each innermost object on one line, so that the file stays short and diffs stay readable. */
export const toJson = (x) => `${JSON.stringify(x, null, 1).replace(/[{[][^{}[\]]*[}\]]/g, (m) => m.replace(/\n\s*/g, " "))}\n`;

async function main() {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const quick = args.includes("--quick");
  const workers = Number(value("--workers") ?? Math.min(8, availableParallelism()));
  const out = value("--out") ?? (quick ? null : HERE);
  const began = performance.now();
  const seconds = () => ((performance.now() - began) / 1000).toFixed(1).padStart(5);
  const results = await evaluate(quick ? QUICK : FULL, { workers, log: (m) => console.log(`${seconds()} s  ${m}`) });
  results.mode = quick ? "quick" : "full";
  if (out) {
    mkdirSync(join(out, "charts"), { recursive: true });
    writeFileSync(join(out, "results.json"), toJson(results));
    writeFileSync(join(out, "RESULTS.md"), report(results));
    for (const [name, svg] of Object.entries(charts(results))) writeFileSync(join(out, "charts", name), svg);
  }
  for (const s of results.sample) {
    console.log(`\n${s.schoolId}, ${s.cut ? "power cut 12:00-14:00" : "no power cut"}, ${s.heatDays.normal.days} heat days (simulated)`);
    for (const id of PLAN_IDS) {
      const t = s.heatDays[id];
      console.log(`  ${id.padEnd(10)} hot student-hours ${t.hot.toFixed(0).padStart(6)}   degree-hours ${t.deg.toFixed(0).padStart(7)}   lesson hours kept ${t.keptPct.toFixed(1)}%`);
    }
  }
  console.log(`\nDone in ${seconds().trim()} s with ${workers} workers. ${out ? `Written to ${out}` : "Quick mode: nothing written."}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
