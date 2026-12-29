#!/usr/bin/env node
// Optional browser smoke test. NOT part of npm test: it needs Playwright and Chromium, which ShadeBell itself does not.
//   npm install --prefix /tmp/pw playwright && npx --prefix /tmp/pw playwright install chromium
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node tests/qa-browser.mjs
//   AXE=/path/to/axe.min.js adds an axe-core scan of each state.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createAppServer, listen } from "../server.mjs";
import { SCHOOLS } from "../app/data/index.js";

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright"));
} catch {
  console.error("This optional test needs Playwright. Set PLAYWRIGHT to its folder; see the top of this file. Nothing was tested.");
  process.exit(2);
}
const axeSource = process.env.AXE && readFileSync(process.env.AXE, "utf8");
const server = createAppServer(), url = `http://localhost:${await listen(server, 18080)}/`;
const browser = await chromium.launch();
const errors = [];
let failed = 0;
const watch = (page) => {
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push("a dialog opened"); d.dismiss(); });
};
const ready = async (page) => { await page.waitForTimeout(40); await page.waitForFunction(() => document.documentElement.dataset.ready === "true"); };
const open = async (width, height, before) => {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" }), page = await context.newPage();
  watch(page);
  if (before) await page.addInitScript(before);
  await page.goto(url);
  await ready(page);
  return { page, context };
};
const scan = async (page, state) => {
  if (!axeSource) return;
  await page.evaluate(axeSource);
  const { violations } = await page.evaluate(() => axe.run(document));
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes[0].target}`), [], state);
};
const step = async (name, run) => {
  try { await run(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
};

for (const [w, h] of [[320, 640], [360, 740], [768, 1024], [1366, 768], [1920, 1080], [342, 192]]) {
  await step(`${w} by ${h}: plan, details, by class, no sideways scrolling`, async () => {
    const { page, context } = await open(w, h);
    await page.click("#power"); await ready(page);
    await page.click("#move"); await ready(page);
    assert.equal(await page.getAttribute("#plan-shadebell", "aria-pressed"), "true");
    await scan(page, "plan");
    await page.click(".lesson >> nth=3");
    assert.ok(await page.isVisible("#detail"));
    await scan(page, "detail");
    await page.keyboard.press("Escape");
    await page.click("#rows-classes"); await ready(page);
    await page.click('.tabs button:text-is("School day and limits")');
    await scan(page, "by class and settings");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page scrolls sideways");
    await context.close();
  });
}
await step("keyboard focus is kept when the page redraws", async () => {
  const { page, context } = await open(1366, 768);
  const lost = async (what) => assert.notEqual(await page.evaluate(() => document.activeElement.tagName), "BODY", `focus lost after ${what}`);
  for (const [what, selector] of [["Move lessons", "#move"], ["Add a room", 'button:text-is("Add a room")'], ["Remove a room", '[aria-label="Remove Room 12"]'], ["a weather day", ".days button >> nth=1"]]) {
    await page.focus(selector); await page.keyboard.press("Enter"); await ready(page); await lost(what);
  }
  await context.close();
});
await step("markup and very long names in a school file stay plain text", async () => {
  const { page, context } = await open(1366, 768);
  for (const name of ["<img src=x onerror=alert(1)>", "W".repeat(120)]) {
    const school = structuredClone(SCHOOLS[0].school);
    school.name = name;
    for (const list of [school.rooms, school.classes, school.teachers]) for (const item of list) item.name = name;
    for (const l of school.lessons) l.subject = name;
    await page.setInputFiles("#file-json", { name: "s.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(school)) });
    await page.waitForTimeout(200); await ready(page);
    assert.ok((await page.textContent("#setting")).startsWith(name));
    assert.equal(await page.locator('img[src="x"]').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page scrolls sideways");
  }
  await context.close();
});
await step("damaged storage still opens the app", async () => {
  for (const raw of ["{", "[]", '{"school":0}', '{"school":{}}', '{"forecast":{}}']) {
    const { page, context } = await open(1366, 768, `localStorage.setItem("shadebell.v1", ${JSON.stringify(raw)})`);
    assert.equal(await page.locator(".lesson").count(), SCHOOLS[0].school.lessons.length);
    await context.close();
  }
});
await step("one printed page for each class", async () => {
  const { page, context } = await open(1366, 768);
  await page.click("#move"); await ready(page);
  await page.selectOption("#notice-class", "all");
  const pdf = (await page.pdf({ format: "A4" })).toString("latin1");
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g).length, SCHOOLS[0].school.classes.length);
  await context.close();
});
await step("opens and plans without a connection", async () => {
  const { page, context } = await open(1366, 768);
  await page.waitForFunction(() => /saved on this device/.test(document.getElementById("offline").textContent));
  await context.setOffline(true);
  await page.reload(); await ready(page);
  await page.click("#move"); await ready(page);
  await context.close();
});
await step("the single file opens by double-click", async () => {
  const context = await browser.newContext({ offline: true, reducedMotion: "reduce" }), page = await context.newPage();
  watch(page);
  await page.goto(new URL("../dist/shadebell.html", import.meta.url).href);
  await ready(page);
  await page.click("#move"); await ready(page);
  await context.close();
});
await step("no console errors or warnings in any flow", async () => assert.deepEqual(errors, []));
if (!axeSource) console.log("note  AXE is not set, so no accessibility scan was run");
await browser.close();
server.closeAllConnections?.();
server.close();
process.exit(failed ? 1 : 0);
