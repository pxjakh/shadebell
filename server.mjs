#!/usr/bin/env node
// Small static server for ./app. No dependencies.
//   node server.mjs              http://localhost:8080, or the next free port
//   PORT=9000 node server.mjs    start looking from another port
//   HOST=0.0.0.0 node server.mjs let other devices on the same network open it
// Without Node, Python does the same job:
//   python3 -m http.server 8080 --bind 127.0.0.1 --directory app
import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP_DIR = fileURLToPath(new URL("./app", import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Real path of the file to serve, or null. Links that lead outside root count as missing. */
async function findFile(root, requestUrl) {
  let path;
  try {
    path = decodeURIComponent(requestUrl.split(/[?#]/, 1)[0]);
  } catch {
    return null;
  }
  const parts = path.split("/");
  if (!path.startsWith("/") || /[\\\0]/.test(path) || parts.some((p) => p.startsWith("."))) return null;
  try {
    const realRoot = await realpath(root);
    let file = await realpath(join(realRoot, ...parts));
    if ((await stat(file)).isDirectory()) {
      if (!path.endsWith("/")) return { redirect: `${parts.map(encodeURIComponent).join("/").replace(/^\/+/, "/")}/` };
      file = await realpath(join(file, "index.html"));
    }
    return file.startsWith(realRoot + sep) && (await stat(file)).isFile() ? { file } : null;
  } catch {
    return null;
  }
}

export function createAppServer(root = APP_DIR) {
  return createServer(async (req, res) => {
    const send = (status, headers, body = "") => {
      res.writeHead(status, {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": Buffer.byteLength(body),
        ...headers,
      });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const plain = { "Content-Type": "text/plain; charset=utf-8" };
    try {
      if (req.method !== "GET" && req.method !== "HEAD") return send(405, { ...plain, Allow: "GET, HEAD" }, "Method not allowed\n");
      const found = await findFile(root, req.url);
      if (!found) return send(404, plain, "Not found\n");
      if (found.redirect) return send(301, { ...plain, Location: found.redirect });
      const type = MIME[extname(found.file).toLowerCase()] ?? "application/octet-stream";
      send(200, { "Content-Type": type }, await readFile(found.file));
    } catch (err) {
      console.error(err);
      if (res.headersSent) res.destroy();
      else send(500, plain, "Server error\n");
    }
  });
}

/** Listens on port, or the next free one of the 50 after it. Resolves to the port in use. */
export async function listen(server, port, host = "127.0.0.1") {
  for (let p = port; p <= Math.min(65535, port + 50); p++) {
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(p, host, () => {
          server.off("error", reject);
          resolve();
        });
      });
      return server.address().port;
    } catch (err) {
      if (err.code !== "EADDRINUSE") throw err;
    }
  }
  throw new Error(`No free port between ${port} and ${Math.min(65535, port + 50)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`PORT must be a number from 0 to 65535, got "${process.env.PORT}"`);
    process.exit(1);
  }
  try {
    const used = await listen(createAppServer(), port, process.env.HOST || "127.0.0.1");
    if (port && used !== port) console.log(`Port ${port} is busy.`);
    console.log(`ShadeBell is running at http://localhost:${used}/ (Ctrl+C to stop)`);
  } catch (err) {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  }
}
