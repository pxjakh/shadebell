import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppServer, listen } from "../server.mjs";

// http.request keeps "../" in the path; fetch would tidy it away.
const get = (port, path, method = "GET") =>
  new Promise((resolve, reject) => {
    http.request({ host: "127.0.0.1", port, path, method }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d)).on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on("error", reject).end();
  });

test("static server", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shadebell-"));
  const root = join(dir, "app");
  await mkdir(join(root, "ui"), { recursive: true });
  await writeFile(join(dir, "secret.txt"), "SECRET");
  await writeFile(join(root, ".env"), "SECRET");
  await writeFile(join(root, "index.html"), "<p>home");
  await writeFile(join(root, "ui/index.html"), "<p>ui");
  await writeFile(join(root, "ui/main.js"), "1;");
  await writeFile(join(root, "a b.css"), "p{}");
  await writeFile(join(root, "manifest.webmanifest"), "{}");
  await symlink(join(dir, "secret.txt"), join(root, "link.txt"));
  const server = createAppServer(root);
  const second = createAppServer(root);
  const port = await listen(server, 0);
  t.after(async () => {
    server.close();
    second.close();
    await rm(dir, { recursive: true });
  });

  await t.test("serves files with the right type and no caching", async () => {
    const home = await get(port, "/?x=1");
    assert.equal(home.status, 200);
    assert.equal(home.body, "<p>home");
    assert.match(home.headers["content-type"], /^text\/html/);
    assert.equal(home.headers["cache-control"], "no-store");
    assert.match((await get(port, "/ui/main.js")).headers["content-type"], /^text\/javascript/);
    assert.match((await get(port, "/a%20b.css")).headers["content-type"], /^text\/css/);
    assert.match((await get(port, "/manifest.webmanifest")).headers["content-type"], /^application\/manifest\+json/);
    assert.equal((await get(port, "/ui")).headers.location, "/ui/");
    assert.equal((await get(port, "//ui")).headers.location, "/ui/");
    const head = await get(port, "/", "HEAD");
    assert.equal(head.body, "");
    assert.equal(head.headers["content-length"], "7");
  });

  await t.test("never leaves the app folder", async () => {
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/ui/../../secret.txt", "/..%5csecret.txt", "/link.txt", "/.env", "/%00", "/%zz", "/missing"]) {
      const r = await get(port, path);
      assert.equal(r.status, 404, path);
      assert.doesNotMatch(r.body, /SECRET/);
    }
    assert.equal((await get(port, "/", "POST")).status, 405);
  });

  await t.test("moves to the next free port when busy", async () => {
    const other = await listen(second, port);
    assert.ok(other > port);
    assert.equal((await get(other, "/")).status, 200);
  });
});
