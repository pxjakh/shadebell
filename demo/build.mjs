#!/usr/bin/env node
// Rebuilds demo.mp4, demo.srt and the gallery screenshots from the real, running app.
//   node demo/build.mjs            everything (about 4 minutes)
//   node demo/build.mjs --shots    screenshots only
//   node demo/build.mjs --film     film only
// Needs: Playwright with Chromium (or set PLAYWRIGHT=/path/to/playwright), ffmpeg, Xvfb,
// and Python 3 with numpy and scipy for the music. The app itself needs none of these.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const DEMO = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(DEMO, "..");
const WORK = join(DEMO, "work");
mkdirSync(WORK, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} failed\n${(r.stderr || "").slice(-1500)}`);
  return r;
};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = createServer((req, res) => {
  try {
    let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (path.endsWith("/")) path += "index.html";
    if (!/^\/(app|demo)\//.test(path)) throw 0;
    const body = readFileSync(join(ROOT, path));
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "text/plain" }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---------- screenshots ----------
async function shots() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const ready = () => page.waitForSelector("html[data-ready=true]");
  await page.goto(`${BASE}/app/`); await ready();
  await page.screenshot({ path: join(DEMO, "screenshot-1-before.png") });
  await page.getByTestId("move-lessons").click(); await sleep(300); await ready(); await sleep(400);
  await page.mouse.move(5, 5);
  await page.screenshot({ path: join(DEMO, "screenshot-2-after.png") });
  await page.locator("#changes").evaluate((el) => el.scrollIntoView()); await sleep(500);
  await page.screenshot({ path: join(DEMO, "screenshot-3-reasons.png") });
  await browser.close();
}

// ---------- film ----------
const results = JSON.parse(readFileSync(join(ROOT, "eval/results.json"), "utf8"));
const rows = metricRows(results);

function metricRows(r) {
  const city = r.sample.find((x) => x.schoolId === "city" && x.cut); // written by eval/run.mjs
  const { days } = city.heatDays.normal; // 30, as stated on the card
  const row = (name, id, me) => ({ name, me, hot: Math.round(city.heatDays[id].hot / days), kept: Math.round((100 * city.heatDays[id].held) / city.heatDays[id].sched) });
  return [row("Normal timetable", "normal"), row("Start at 06:45", "earlier"), row("Short day", "short"), row("ShadeBell", "shadebell", true)];
}

async function film() {
  const display = ":97";
  const xvfb = spawn("Xvfb", [display, "-screen", "0", "1922x1082x24", "-nocursor"], { stdio: "ignore" });
  await sleep(1200);
  const env = { ...process.env, DISPLAY: display };
  const browser = await chromium.launch({ headless: false, env, ignoreDefaultArgs: ["--enable-automation"],
    args: ["--kiosk", "--window-position=0,0", "--window-size=1920,1080", "--hide-scrollbars", "--disable-infobars", "--force-device-scale-factor=1"] });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();
  const problems = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(`${BASE}/demo/stage.html`);
  const cdp = await context.newCDPSession(page);
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "fullscreen" } });
  await sleep(800);
  const size = await page.evaluate(() => [innerWidth, innerHeight]);
  if (size[0] < 1920 || size[1] < 1080) throw new Error(`window is ${size}`);
  await page.evaluate((src) => { document.getElementById("app").src = src; }, `${BASE}/app/`);
  const app = page.frameLocator("#app");
  const frame = () => page.frames().find((f) => f.url().includes("/app/"));
  await app.locator("html[data-ready=true]").waitFor();
  await page.evaluate((r) => stage.metrics(r), rows);
  await page.evaluate(() => { stage.card("title"); });
  await sleep(1000);

  const raw = join(WORK, "raw.mkv");
  const rec = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "x11grab", "-draw_mouse", "0", "-framerate", "30", "-video_size", "1920x1080", "-i", display,
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv420p", raw], { stdio: ["pipe", "ignore", "inherit"] });
  await sleep(2500);

  const cues = [];
  let t0;
  const now = () => (performance.now() - t0) / 1000;
  const at = async (s) => { const w = s - now(); if (w < -0.35) console.warn(`late by ${(-w).toFixed(2)} s at ${s}`); if (w > 0) await sleep(w * 1000); };
  const say = async (sec, cap) => { await page.evaluate(([a, b]) => stage.say(a, b), [sec, cap]); const t = now(); if (cues.length) cues.at(-1).end = t; cues.push({ start: t, sec, cap }); };
  const card = (id) => page.evaluate((i) => stage.card(i), id);
  const point = async (loc, dx = 0.5, dy = 0.5) => { const b = await loc.boundingBox(); const p = [b.x + b.width * dx, b.y + b.height * dy]; await page.evaluate((q) => stage.to(...q), p); await sleep(800); return p; };
  const press = async (loc) => { const p = await point(loc); await page.evaluate((q) => stage.click(...q), p); await loc.evaluate((el) => el.click()); };
  const scroll = (sel, off = 0) => frame().evaluate(([s, o]) => {
    const to = s ? document.querySelector(s).getBoundingClientRect().top + scrollY - o : 0, from = scrollY, t = performance.now();
    const root = document.documentElement; root.style.scrollBehavior = "auto";
    return new Promise((done) => { const step = (n) => { const k = Math.min(1, (n - t) / 1100), e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2; scrollTo(0, from + (to - from) * e); k < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
  }, [sel, off]);
  const id = (x) => app.getByTestId(x);

  t0 = performance.now();
  await page.evaluate(() => stage.go());
  // 0:00 intro
  await say("Climate Action", "ShadeBell helps schools without air conditioning get through dangerous heat.");
  await at(5.5); await card("problem"); await say("The problem", "Closing keeps children out of the heat, but it also stops their lessons.");
  await at(10.5); await say("Who it is for", "Head teachers who must decide what to do tomorrow, often with no reliable internet.");
  // 0:15 core workflow
  await at(15.5); await card(null); await say("The normal day", "A made-up city school, on real Dhaka weather from 29 April 2024. Each block is one lesson.");
  await at(21.5); await page.evaluate(() => stage.cursor(1)); await say("The normal day", "41 of 48 lessons are estimated to feel like 39.4 °C or hotter. Darker means hotter.");
  await at(26.5); await say("Why is it hot?", "Class 6A sits under a metal roof. Select a lesson to see what adds the heat.");
  await press(id("lesson-6a-1"));
  await at(33); await press(id("lesson-detail").getByRole("button", { name: "Close" })); await say("Move the lesson", "Press one button, and lessons move to cooler rooms and hours.");
  await press(id("move-lessons"));
  await at(39.5); await say("Move the lesson", "Every lesson is kept. 18 are too hot instead of 41, and ShadeBell lists the ones that still are.");
  // 0:46 stress test
  await at(46); await say("Stress test: power cut", "Now the power fails from 12:00 to 14:00. No fans, no computers.");
  await press(id("plan-normal")); await sleep(1500); await press(id("power-toggle"));
  await at(52.5); await say("Stress test: power cut", "On the normal timetable, two computer lessons are lost and 39 more are too hot.");
  await at(58); await say("Stress test: short day", "Sending children home at 11:30 cuts the heat, but loses half of the lesson hours.");
  await press(id("plan-short"));
  await at(65); await say("Stress test: ShadeBell", "ShadeBell moves computer lessons out of the power cut. All 36 lesson hours stay.");
  await press(id("plan-shadebell"));
  await at(72); await say("Reasons, not orders", "Every move comes with a reason that a head teacher can check.");
  await page.evaluate(() => stage.cursor(0)); await scroll("#changes", 0);
  await at(78.5); await say("Ready for the noticeboard", "Print the new day, or copy it as a text message. It all works offline.");
  await scroll("#print", 0);
  await at(84); await scroll(null); await page.evaluate(() => stage.cursor(1)); await say("Mild day", "And on a mild day, with the power on, ShadeBell leaves the timetable alone.");
  await press(id("power-toggle")); await press(id("scenario-mild"));
  // 1:30 impact
  await at(90.5); await page.evaluate(() => stage.cursor(0)); await card("metrics"); await sleep(500); await page.evaluate(() => stage.grow());
  await say("Does it help?", "In simulation, too-hot student-hours fall by 80% and every lesson is kept.");
  await at(97); await say("How sure are we?", "If every number in our heat model is wrong, the typical cut is still 62%.");
  await at(102.5); await say("Honest limits", "On the hottest-feeling day the cut was only 25%. Some days no room is cool enough.");
  // 1:48 outro
  await at(108.5); await card("outro"); await say("What comes next", "Next: thermometers in real classrooms, to test these estimates with a real school.");
  await at(116); const total = now(); cues.at(-1).end = total;
  await sleep(700);
  rec.stdin.write("q"); await new Promise((r) => rec.on("close", r));
  await browser.close(); xvfb.kill();
  if (problems.length) throw new Error("console problems while filming:\n" + problems.join("\n"));

  // The stage is magenta until the film starts, so the first other frame is time zero.
  const px = spawnSync("ffmpeg", ["-loglevel", "error", "-t", "8", "-i", raw, "-vf", "scale=1:1:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { maxBuffer: 1 << 24 }).stdout;
  let first = 0; while (px[first * 3 + 1] < 30 && px[first * 3] > 200) first++;
  const cut = first / 30;

  const stamp = (s) => { const ms = Math.round(s * 1000); const p = (v, l = 2) => String(v).padStart(l, "0"); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  writeFileSync(join(DEMO, "demo.srt"), cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.cap}\n`).join("\n"));
  const wav = join(WORK, "music.wav");
  run("python3", [join(DEMO, "music.py"), total.toFixed(3), wav]);
  run("ffmpeg", ["-y", "-loglevel", "error", "-ss", cut.toFixed(3), "-t", total.toFixed(3), "-i", raw, "-i", wav,
    "-vf", `fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 0.8).toFixed(2)}:d=0.8,format=yuv420p`,
    "-map", "0:v", "-map", "1:a", "-map_metadata", "-1", "-metadata", "title=ShadeBell: Move the lesson, not the learning", "-metadata", "artist=Palash Jakhotia",
    "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-profile:v", "high", "-r", "30", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", join(DEMO, "demo.mp4")]);
  console.log(`demo.mp4: ${total.toFixed(1)} s, started at frame ${first}, ${cues.length} captions`);
}

try {
  if (!process.argv.includes("--film")) await shots();
  if (!process.argv.includes("--shots")) await film();
} finally { server.close(); }
