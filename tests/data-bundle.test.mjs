import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { buildSingle, bundleModules, parseModule, tokenize } from "../scripts/build-single.mjs";

const FIXTURE = fileURLToPath(new URL("./fixtures/single-app/", import.meta.url));
const plain = (v) => JSON.parse(JSON.stringify(v));

test("bundle behaves the same as the real modules", async () => {
  await import(pathToFileURL(join(FIXTURE, "ui/main.js")));
  const expected = plain(globalThis.fixtureResult);
  const { html, files, warnings } = await buildSingle(join(FIXTURE, "index.html"));
  const context = vm.createContext({});
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  vm.runInContext(script, context);
  assert.deepEqual(plain(context.fixtureResult), expected);
  assert.equal(expected.side, 1);
  assert.equal(expected.even, true);
  assert.ok(files.includes("ui/lib/cycle-b.js"));
  assert.equal(warnings.filter((w) => w.startsWith("circular import")).length, 1);
});

test("the page is self-contained and script text cannot end the script early", async () => {
  const { html } = await buildSingle(join(FIXTURE, "index.html"));
  assert.equal(html.match(/<\/script/gi).length, 1);
  assert.equal(html.match(/<script/gi).length, 1);
  const markup = html.replace(/<script>[\s\S]*<\/script>/, "");
  assert.doesNotMatch(markup, /\s(?:src|href)=["']?(?!["']|data:|#)/i);
  assert.doesNotMatch(markup, /type=["']module|rel=["']manifest|@import/);
  assert.match(html, /<title>Fixture \$& \$1<\/title>/);
  assert.match(html, /color: rgb\(1, 2, 3\)/);
  assert.match(html, /url\("data:image\/svg\+xml;base64,/);
  assert.match(html, /script-src 'self' 'sha256-/);
  assert.match(html, /style-src 'self' 'sha256-/);
  assert.ok(html.indexOf("<script>") > html.indexOf('id="out"'), "script runs after the page content");
});

test("the real engine and data modules bundle and run", async () => {
  const root = fileURLToPath(new URL("../app/", import.meta.url));
  for (const entry of ["data/io.js", "data/index.js", "engine/explain.js", "engine/metrics.js"]) {
    const { code, files } = await bundleModules(join(root, entry), root);
    vm.runInNewContext(code, {});
    assert.ok(files.includes(entry));
  }
});

test("unsupported syntax stops the build with a file and line", () => {
  const cases = {
    "const a = 1;\nconst m = import('./x.js');": /m\.js:2: dynamic import/,
    "console.log(import.meta.url)": /import\.meta/,
    'import x from "react";': /not a relative path/,
    'import x from "https://a.b/c.js";': /not a relative path/,
    'import x from "./d.json" with { type: "json" };': /attributes/,
    "export let count = 0;": /exported let/,
    "let count = 0;\nexport { count };": /declared with let or var/,
    "export const { a, b } = obj;": /destructuring/,
    "export const a = 1; export { a };": /exported twice/,
    "export 5;": /expected|unsupported/,
    "const s = `abc": /never closed/,
    "function f() {": /never closed/,
    "f());": /unexpected \)/,
  };
  for (const [code, message] of Object.entries(cases)) assert.throws(() => parseModule(code, "m.js"), message, code);
});

test("missing files, missing exports and top-level await stop the build", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shadebell-"));
  try {
    const build = async (files) => {
      for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
      return bundleModules(join(dir, "main.js"));
    };
    await assert.rejects(build({ "main.js": 'import "./gone.js";' }), /main\.js: cannot read gone\.js/);
    await assert.rejects(build({ "main.js": 'import { b } from "./a.js";', "a.js": "export const a = 1;" }), /no export named "b"/);
    await assert.rejects(build({ "main.js": "await 1;" }), /await/);
    await mkdir(join(dir, "app"));
    const page = (body) => writeFile(join(dir, "index.html"), body).then(() => buildSingle(join(dir, "index.html")));
    await assert.rejects(page("<p>no script</p>"), /no <script/);
    await assert.rejects(page('<script src="https://cdn.example/x.js" type="module"></script>'), /remote script/);
    await assert.rejects(page('<link rel="stylesheet" href="https://fonts.example/x.css"><script type="module" src="a.js"></script>'), /remote link/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("tokenizer tells division from regular expressions", () => {
  const kinds = (code) => tokenize(code).filter((t) => t.t === "re").map((t) => t.v);
  assert.deepEqual(kinds("a / b / c"), []);
  assert.deepEqual(kinds("x = (a + b) / 2; y = c[0] / d / 1"), []);
  assert.deepEqual(kinds("if (a) /x\\/y/.test(b)"), ["/x\\/y/"]);
  assert.deepEqual(kinds("return /[/]/g"), ["/[/]/g"]);
  assert.deepEqual(kinds("`${a / b}/c/${/d/.source}`"), ["/d/"]);
  assert.deepEqual(kinds("i++ / 2 / 3"), []);
});
