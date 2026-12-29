#!/usr/bin/env node
// Optional: saves eval/charts/*.svg as PNG at twice the size. Needs Playwright, which the evaluation does not.
//   node eval/export-png.mjs [charts folder]        PLAYWRIGHT=/path/to/playwright to use another copy
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = resolve(process.argv[2] ?? fileURLToPath(new URL("./charts", import.meta.url)));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "/opt/node-tools/node_modules/playwright");
const browser = await chromium.launch();
try {
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".svg")).sort()) {
    const svg = readFileSync(join(dir, name), "utf8");
    const [, w, h] = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
    const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2 });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
    await page.screenshot({ path: join(dir, name.replace(/\.svg$/, ".png")) });
    await page.close();
    console.log(`${name} -> ${name.replace(/\.svg$/, ".png")}`);
  }
} finally {
  await browser.close();
}
