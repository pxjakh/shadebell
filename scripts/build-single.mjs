#!/usr/bin/env node
// Bundles app/index.html, its CSS, images and ES modules into one file that opens by double-click.
//   node scripts/build-single.mjs [index.html] [output.html]
//
// Browsers refuse ES modules over file://, so each module becomes a function in a small registry.
// Supported: every static import form, export of declarations, lists with renames, re-exports,
// `export *`, `export * as` and default. Anything else stops the build with file and line: dynamic
// import(), import.meta, import attributes, package names, top-level await, exported `let`/`var`
// (importers get a copy of the value, not a live link), destructured exports.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Script } from "node:vm";

const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "instanceof", "yield", "await", "default", "extends"]);
const PAREN_KEYWORDS = new Set(["if", "while", "for", "with"]);
const IMAGE_MIME = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff" };

/** Splits JavaScript into tokens { t: "word"|"num"|"str"|"tpl"|"re"|"p", v, start, end, depth, nl }. */
export function tokenize(code, file = "code") {
  const tokens = [];
  const closers = []; // open brackets; "${" marks a template hole
  const parenStarts = []; // for each open "(", whether it follows if/while/for
  let pos = 0;
  let nl = false;
  let afterControlParen = false;
  const fail = (message, at = pos) => {
    throw new Error(`${file}:${code.slice(0, at).split("\n").length}: ${message}`);
  };
  const push = (t, start) => {
    tokens.push({ t, v: code.slice(start, pos), start, end: pos, depth: closers.length, nl });
    nl = false;
  };
  const regexAllowed = () => {
    const last = tokens.at(-1);
    if (!last) return true;
    if (last.t === "word") return REGEX_AFTER_WORD.has(last.v) && tokens.at(-2)?.v !== ".";
    if (last.t !== "p") return last.t === "tpl" && last.v.endsWith("${");
    if (last.v === ")") return afterControlParen;
    // After "}" a slash is read as a regex: it follows a block far more often than an object literal.
    return last.v !== "]" && last.v !== "++" && last.v !== "--";
  };
  const template = (start) => {
    while (pos < code.length) {
      const ch = code[pos];
      if (ch === "\\") pos += 2;
      else if (ch === "`") {
        pos++;
        return push("tpl", start);
      } else if (ch === "$" && code[pos + 1] === "{") {
        pos += 2;
        push("tpl", start);
        return closers.push("${");
      } else pos++;
    }
    fail("template text is never closed", start);
  };

  while (pos < code.length) {
    const start = pos;
    const ch = code[pos];
    if (/\s/.test(ch)) {
      if (ch === "\n") nl = true;
      pos++;
    } else if (code.startsWith("//", pos)) {
      while (pos < code.length && code[pos] !== "\n") pos++;
    } else if (code.startsWith("/*", pos)) {
      const end = code.indexOf("*/", pos + 2);
      if (end < 0) fail("comment is never closed");
      if (code.slice(pos, end).includes("\n")) nl = true;
      pos = end + 2;
    } else if (ch === '"' || ch === "'") {
      pos++;
      while (code[pos] !== ch) {
        if (pos >= code.length || code[pos] === "\n") fail("text is never closed", start);
        pos += code[pos] === "\\" ? 2 : 1;
      }
      pos++;
      push("str", start);
    } else if (ch === "`") {
      pos++;
      template(start);
    } else if (/[\p{ID_Start}$_#\\]/u.test(String.fromCodePoint(code.codePointAt(pos)))) {
      pos += /^[\p{ID_Continue}$\u200c\u200d#\\]+/u.exec(code.slice(pos))[0].length;
      push("word", start);
    } else if (/\d/.test(ch) || (ch === "." && /\d/.test(code[pos + 1] ?? ""))) {
      pos += /^(0[xXbBoO][\da-fA-F_]+n?|(\d[\d_]*)?\.?[\d_]*([eE][+-]?[\d_]+)?n?)/.exec(code.slice(pos, pos + 400))[0].length;
      push("num", start);
    } else if (ch === "/" && regexAllowed()) {
      pos++;
      let inClass = false;
      while (inClass || code[pos] !== "/") {
        if (pos >= code.length || code[pos] === "\n") fail("could not read this / as a division or a regular expression", start);
        if (code[pos] === "\\") pos++;
        else if (code[pos] === "[") inClass = true;
        else if (code[pos] === "]") inClass = false;
        pos++;
      }
      pos++;
      while (/[a-z]/i.test(code[pos] ?? "")) pos++;
      push("re", start);
    } else if ("([{".includes(ch)) {
      const last = tokens.at(-1);
      if (ch === "(") parenStarts.push(last?.t === "word" && PAREN_KEYWORDS.has(last.v) && tokens.at(-2)?.v !== ".");
      pos++;
      push("p", start);
      closers.push(ch);
    } else if (")]}".includes(ch)) {
      const open = closers.pop();
      if (open === "${" && ch === "}") {
        pos++;
        template(start);
        continue;
      }
      if (!open || "([{".indexOf(open) !== ")]}".indexOf(ch)) fail(`unexpected ${ch}`);
      if (ch === ")") afterControlParen = parenStarts.pop();
      pos++;
      push("p", start);
    } else {
      pos += ["=>", "++", "--", "**", "?."].some((op) => code.startsWith(op, pos)) ? 2 : 1;
      push("p", start);
    }
  }
  if (closers.length) fail(`${closers.at(-1)} is never closed`);
  return tokens;
}

/** Reads imports and exports, and returns the code with them cut out. */
export function parseModule(code, file) {
  const tokens = tokenize(code, file);
  const edits = []; // { start, end, text }
  const imports = []; // { spec, names: [{ from, to }], namespace }
  const exports = []; // { name, local } | { name, spec, from } | { name, spec, namespace: true }
  const stars = []; // specifiers of `export * from`
  const deps = []; // specifiers in order of appearance
  const mutable = new Set(); // top-level let/var
  let i = 0;

  const fail = (message, token = tokens[Math.min(i, tokens.length - 1)]) => {
    throw new Error(`${file}:${code.slice(0, token.start).split("\n").length}: ${message}`);
  };
  const peek = (v) => tokens[i]?.v === v;
  const take = (v) => (peek(v) ? tokens[i++] : fail(`expected ${v}, found ${tokens[i]?.v ?? "end of file"}`));
  const word = () => (tokens[i]?.t === "word" ? tokens[i++].v : fail(`expected a name, found ${tokens[i]?.v ?? "end of file"}`));
  const specifier = () => {
    const token = tokens[i++];
    if (token?.t !== "str") fail("expected a file name in quotes", token);
    const spec = token.v.slice(1, -1);
    if (!/^\.\.?\//.test(spec) || spec.includes("\\")) fail(`"${spec}" is not a relative path. Packages and URLs cannot be bundled.`, token);
    if (tokens[i]?.v === "with" || (tokens[i]?.v === "assert" && !tokens[i].nl)) fail("import attributes are not supported");
    deps.push(spec);
    return spec;
  };
  const nameList = () => {
    const names = [];
    take("{");
    while (!peek("}")) {
      const from = word();
      const to = peek("as") ? (i++, word()) : from;
      names.push({ from, to });
      if (!peek("}")) take(",");
    }
    take("}");
    return names;
  };
  const cut = (first, text = "") => {
    if (peek(";")) i++;
    // Keep the line count, so line numbers in errors still match the source.
    const end = tokens[i - 1].end;
    edits.push({ start: first.start, end, text: text + "\n".repeat(code.slice(first.start, end).split("\n").length - 1) });
  };
  /** Names declared by const/let/var at token i. Only plain names are read. */
  const declared = (strict) => {
    const names = [];
    let j = i + 1;
    for (;;) {
      if (tokens[j]?.t !== "word") {
        if (strict) fail("destructuring in an export is not supported. Declare first, then export { names }.", tokens[j]);
        return names;
      }
      names.push(tokens[j].v);
      j++;
      while (tokens[j] && !(tokens[j].depth === 0 && (tokens[j].v === "," || tokens[j].v === ";"))) {
        if (tokens[j].depth === 0 && tokens[j].nl && /^(import|export|const|let|var|function|class|async|if|for|while|return|try)$/.test(tokens[j].v)) return names;
        j++;
      }
      if (tokens[j]?.v !== ",") return names;
      j++;
      if (strict && tokens[j]?.t === "word" && !/^[=,;]$/.test(tokens[j + 1]?.v ?? ";")) {
        fail("could not read this export. End the statement with a semicolon.", tokens[j]);
      }
    }
  };

  tokens.forEach((token, k) => {
    if (token.v !== "import" || token.t !== "word" || [".", "?."].includes(tokens[k - 1]?.v)) return;
    if (tokens[k + 1]?.v === "(" && tokens[k - 1]?.v !== "function") fail("dynamic import() is not supported", token);
    if (tokens[k + 1]?.v === ".") fail("import.meta is not supported", token);
  });

  while (i < tokens.length) {
    const first = tokens[i];
    if (first.depth !== 0 || first.t !== "word" || [".", "?."].includes(tokens[i - 1]?.v)) {
      i++;
    } else if (first.v === "import") {
      i++;
      const entry = { names: [], namespace: null };
      if (tokens[i]?.t !== "str") {
        if (tokens[i]?.t === "word") {
          entry.names.push({ from: "default", to: word() });
          if (peek(",")) i++;
        }
        if (peek("*")) {
          i++;
          take("as");
          entry.namespace = word();
        } else if (peek("{")) entry.names.push(...nameList());
        take("from");
      }
      entry.spec = specifier();
      imports.push(entry);
      cut(first);
    } else if (first.v === "export") {
      i++;
      if (peek("*")) {
        i++;
        const name = peek("as") ? (i++, word()) : null;
        take("from");
        const spec = specifier();
        if (name) exports.push({ name, spec, namespace: true });
        else stars.push(spec);
        cut(first);
      } else if (peek("{")) {
        const names = nameList();
        if (peek("from")) {
          i++;
          const spec = specifier();
          names.forEach((n) => exports.push({ name: n.to, spec, from: n.from }));
        } else names.forEach((n) => exports.push({ name: n.to, local: n.from, token: first }));
        cut(first);
      } else if (peek("default")) {
        const def = tokens[i++];
        let j = i;
        if (tokens[j]?.v === "async" && tokens[j + 1]?.v === "function" && !tokens[j + 1].nl) j++;
        const isDeclaration = tokens[j]?.v === "function" || tokens[j]?.v === "class";
        if (isDeclaration) {
          let k = j + 1;
          if (tokens[k]?.v === "*") k++;
          const named = tokens[k]?.t === "word" && tokens[k].v !== "extends";
          exports.push({ name: "default", local: named ? tokens[k].v : "__default" });
          edits.push({ start: first.start, end: def.end, text: "" });
          if (!named) edits.push({ start: tokens[k - 1].end, end: tokens[k - 1].end, text: " __default " });
        } else {
          exports.push({ name: "default", local: "__default" });
          edits.push({ start: first.start, end: def.end, text: "const __default =" });
        }
      } else {
        const next = tokens[i];
        if (next?.v === "let" || next?.v === "var") {
          fail(`exported ${next.v} is not supported: importers would not see later changes. Export a const or a function.`, next);
        } else if (next?.v === "const") declared(true).forEach((name) => exports.push({ name, local: name }));
        else if (next?.v === "function" || next?.v === "class" || next?.v === "async") {
          let j = i + (next.v === "async" ? 2 : 1);
          if (tokens[j]?.v === "*") j++;
          if (tokens[j]?.t !== "word") fail("could not read this export", next);
          exports.push({ name: tokens[j].v, local: tokens[j].v });
        } else fail(`unsupported export: ${next?.v ?? "end of file"}`, first);
        edits.push({ start: first.start, end: first.end, text: "" });
      }
    } else {
      if (first.v === "let" || first.v === "var") declared(false).forEach((name) => mutable.add(name));
      i++;
    }
  }

  const seen = new Set();
  for (const e of exports) {
    if (seen.has(e.name)) throw new Error(`${file}: "${e.name}" is exported twice`);
    seen.add(e.name);
    if (e.local && mutable.has(e.local)) {
      fail(`"${e.local}" is exported but declared with let or var: importers would not see later changes. Use const, or export a function.`, e.token ?? tokens[0]);
    }
  }
  let body = "";
  let at = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    body += code.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return { body: body + code.slice(at), imports, exports, stars, deps };
}

/** Bundles the modules reachable from entry. -> { code, files, warnings } */
export async function bundleModules(entry, root = dirname(entry)) {
  const modules = new Map();
  const order = [];
  const warnings = [];
  const idOf = (path) => relative(root, path).split("\\").join("/");

  const visit = async (path, trail, importer) => {
    const id = idOf(path);
    if (trail.includes(id)) {
      warnings.push(`circular import: ${[...trail.slice(trail.indexOf(id)), id].join(" -> ")}. Only functions are safe to use across it while loading.`);
      return;
    }
    if (modules.has(id)) return;
    const source = await readFile(path, "utf8").catch(() => {
      throw new Error(`${importer ?? "build"}: cannot read ${id}`);
    });
    const mod = parseModule(source.replace(/^\uFEFF/, "").replace(/^#!.*/, ""), id);
    mod.link = new Map(mod.deps.map((spec) => [spec, idOf(resolve(dirname(path), spec))]));
    modules.set(id, mod);
    for (const spec of mod.deps) await visit(resolve(dirname(path), spec), [...trail, id], id);
    order.push(id);
  };
  await visit(resolve(entry), [], null);

  // All names a module offers, with `export *` followed. A module's own names win over starred ones.
  const offered = (id, trail = []) => {
    const mod = modules.get(id);
    const names = new Map(mod.exports.map((e) => [e.name, e]));
    if (trail.includes(id)) return names;
    const starred = new Map();
    for (const spec of mod.stars) {
      const target = mod.link.get(spec);
      for (const name of offered(target, [...trail, id]).keys()) {
        if (name === "default" || names.has(name)) continue;
        if (starred.has(name) && mod.link.get(starred.get(name).spec) !== target) {
          throw new Error(`${id}: "${name}" comes from two different \`export *\` files`);
        }
        starred.set(name, { name, spec, from: name });
      }
    }
    return new Map([...names, ...starred]);
  };

  const parts = order.map((id) => {
    const mod = modules.get(id);
    const req = (spec) => `__require(${JSON.stringify(mod.link.get(spec))})`;
    const check = (spec, name) => {
      if (!offered(mod.link.get(spec)).has(name)) throw new Error(`${id}: ${mod.link.get(spec)} has no export named "${name}"`);
    };
    const getters = [...offered(id).values()].map((e) => {
      if (e.from) check(e.spec, e.from);
      const value = e.local ?? (e.namespace ? req(e.spec) : `${req(e.spec)}[${JSON.stringify(e.from)}]`);
      return `${JSON.stringify(e.name)}: () => ${value}`;
    });
    // Load every dependency in source order first, then bind the imported names.
    const loads = [...new Set(mod.deps)].map((spec) => `${req(spec)};`);
    const binds = mod.imports.flatMap((im) => {
      im.names.forEach((n) => check(im.spec, n.from));
      return [
        ...(im.namespace ? [`const ${im.namespace} = ${req(im.spec)};`] : []),
        ...(im.names.length ? [`const { ${im.names.map((n) => `${JSON.stringify(n.from)}: ${n.to}`).join(", ")} } = ${req(im.spec)};`] : []),
      ];
    });
    const text = `__modules[${JSON.stringify(id)}] = function (__export, __require) {
"use strict";
__export({ ${getters.join(", ")} });
${[...loads, ...binds].join(" ")}
${mod.body}
};`;
    try {
      new Script(text, { filename: id });
    } catch (err) {
      throw new Error(`${id}: the bundled module does not parse (${err.message}). Top-level await is not supported.`);
    }
    return text;
  });

  const code = `(function () {
"use strict";
const __modules = Object.create(null);
const __loaded = Object.create(null);
function __load(id) {
  if (__loaded[id]) return __loaded[id];
  const exports = (__loaded[id] = Object.create(null));
  __modules[id].call(undefined, (getters) => {
    for (const name of Object.keys(getters)) Object.defineProperty(exports, name, { enumerable: true, get: getters[name] });
  }, __load);
  return exports;
}
${parts.join("\n")}
__load(${JSON.stringify(idOf(resolve(entry)))});
})();`;
  return { code, files: order, warnings };
}

/** Makes code safe inside <script>. In strings, templates and regular expressions the meaning is the same. */
function escapeScript(code) {
  const safe = code.replace(/<\/(?=script)/gi, "<\\/").replace(/<!--/g, "<\\!--");
  new Script(safe, { filename: "bundle" });
  return safe;
}

const isRemote = (url) => /^([a-z][a-z\d+.-]*:|\/\/)/i.test(url);

async function dataUri(url, dir, from) {
  const file = resolve(dir, decodeURIComponent(url.split(/[?#]/, 1)[0]));
  const mime = IMAGE_MIME[extname(file).toLowerCase()];
  if (!mime) throw new Error(`${from}: do not know how to embed ${url}`);
  const bytes = await readFile(file).catch(() => {
    throw new Error(`${from}: cannot read ${url}`);
  });
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

async function replaceAsync(text, pattern, fn) {
  const results = await Promise.all([...text.matchAll(pattern)].map((m) => fn(...m)));
  let i = 0;
  return text.replace(pattern, () => results[i++]);
}

async function inlineCss(path, trail = []) {
  if (trail.includes(path)) throw new Error(`${path}: circular @import`);
  const css = await readFile(path, "utf8").catch(() => {
    throw new Error(`cannot read stylesheet ${path}`);
  });
  const dir = dirname(path);
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const imported = await replaceAsync(stripped, /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g, async (_, url, media) => {
    if (isRemote(url)) throw new Error(`${path}: remote @import ${url} would not work offline`);
    const inner = await inlineCss(resolve(dir, url), [...trail, path]);
    return media.trim() ? `@media ${media.trim()} {\n${inner}\n}` : inner;
  });
  const done = await replaceAsync(imported, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/g, async (all, a, b, c) => {
    const url = a ?? b ?? c;
    if (/^(data:|#)/i.test(url)) return all;
    if (isRemote(url)) throw new Error(`${path}: remote url(${url}) would not work offline`);
    return `url("${await dataUri(url, dir, path)}")`;
  });
  return done.replace(/<\/(?=style)/gi, "<\\/");
}

const attribute = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? m[1] ?? m[2] ?? m[3] : null;
};

/** A page with a content security policy keeps it, with the embedded code allowed by hash. */
function allowInline(html, scripts, styles) {
  return html.replace(/<meta\b[^>]*http-equiv=["']?content-security-policy["']?[^>]*>/gi, (tag) => {
    const policy = new Map((attribute(tag, "content") ?? "").split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
      const [name, ...values] = d.split(/\s+/);
      return [name.toLowerCase(), values];
    }));
    const add = (name, values) => {
      const current = policy.get(name) ?? policy.get("default-src");
      if (!current || !values.length) return;
      if (values[0] !== "data:" && current.includes("'unsafe-inline'")) return;
      policy.set(name, [...new Set([...current.filter((v) => v !== "'none'"), ...values])]);
    };
    const hashes = (texts) => texts.map((t) => `'sha256-${createHash("sha256").update(t).digest("base64")}'`);
    add("script-src", hashes(scripts));
    add("style-src", hashes(styles));
    add("img-src", ["data:"]);
    add("font-src", ["data:"]);
    return `<meta http-equiv="Content-Security-Policy" content="${[...policy].map(([k, v]) => [k, ...v].join(" ")).join("; ")}">`;
  });
}

/** -> { html, files, warnings } */
export async function buildSingle(indexPath) {
  const dir = dirname(resolve(indexPath));
  const source = await readFile(indexPath, "utf8").catch(() => {
    throw new Error(`cannot read ${indexPath}`);
  });
  const scripts = [];
  const styles = [];
  const files = [];
  const warnings = [];
  const newline = (s) => s.replace(/\r\n?/g, "\n"); // as the browser reads it, so the hashes match
  const embedStyle = (css, media) => {
    const text = newline(`\n${css}\n`);
    styles.push(text);
    return `<style${media ? ` media="${media}"` : ""}>${text}</style>`;
  };

  let html = source.replace(/<!--(?!\[if)[\s\S]*?-->/g, "");
  // Module scripts run after the page is read, so the bundle goes at the end of the body.
  const pending = [];
  html = await replaceAsync(html, /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, async (all) => {
    const open = /^<script\b[^>]*>/i.exec(all)[0];
    const src = attribute(open, "src");
    const type = attribute(open, "type");
    if (src === null) {
      if (type === "module") throw new Error(`${indexPath}: inline module scripts are not supported. Move the code to a file.`);
      if (type === "importmap") throw new Error(`${indexPath}: import maps are not supported.`);
      return all;
    }
    if (type !== "module") throw new Error(`${indexPath}: <script src="${src}"> must have type="module" to be bundled`);
    if (isRemote(src)) throw new Error(`${indexPath}: remote script ${src} would not work offline`);
    pending.push(src);
    return "";
  });
  if (!pending.length) throw new Error(`${indexPath}: no <script type="module" src="..."> found`);
  if (pending.length > 1) throw new Error(`${indexPath}: only one module script can be bundled, found ${pending.join(", ")}`);

  html = await replaceAsync(html, /<link\b[^>]*>/gi, async (tag) => {
    const rel = (attribute(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    const href = attribute(tag, "href") ?? "";
    if (rel.includes("manifest") || rel.includes("modulepreload") || rel.includes("preload")) return ""; // no use in a single file
    if (rel.includes("canonical")) return tag;
    if (isRemote(href)) {
      if (href.startsWith("data:")) return tag;
      throw new Error(`${indexPath}: remote link ${href} would not work offline`);
    }
    if (rel.includes("stylesheet")) return embedStyle(await inlineCss(resolve(dir, href)), attribute(tag, "media"));
    if (rel.some((r) => r.includes("icon"))) {
      const uri = await dataUri(href, dir, indexPath);
      return tag.replace(/(\shref\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/i, (_, name) => `${name}"${uri}"`);
    }
    throw new Error(`${indexPath}: do not know how to bundle ${tag}`);
  });
  html = await replaceAsync(html, /<(?:img|source|image|use)\b[^>]*>/gi, async (tag) => {
    if (attribute(tag, "srcset")) throw new Error(`${indexPath}: srcset is not supported: ${tag}`);
    const url = attribute(tag, "src") ?? attribute(tag, "href") ?? attribute(tag, "xlink:href");
    if (!url || /^(data:|#)/.test(url)) return tag;
    if (isRemote(url)) throw new Error(`${indexPath}: remote image ${url} would not work offline`);
    const uri = await dataUri(url, dir, indexPath);
    return tag.replace(/(\s(?:src|href|xlink:href)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/i, (_, name) => `${name}"${uri}"`);
  });

  const bundle = await bundleModules(resolve(dir, pending[0]), dir);
  files.push(...bundle.files);
  warnings.push(...bundle.warnings);
  for (const word of ["serviceWorker", "new Worker", "fetch("]) {
    if (bundle.code.includes(word)) warnings.push(`the code uses ${word.replace("(", "")}, which does not work from file://. Make sure the page copes without it.`);
  }
  const script = newline(`\n${escapeScript(bundle.code)}\n`);
  scripts.push(script);
  const end = html.toLowerCase().lastIndexOf("</body");
  const at = end < 0 ? html.length : end;
  html = `${html.slice(0, at)}<script>${script}</script>\n${html.slice(at)}`;
  return { html: allowInline(html, scripts, styles), files, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = (p) => fileURLToPath(new URL(p, import.meta.url));
  const input = process.argv[2] ?? here("../app/index.html");
  const output = process.argv[3] ?? here("../dist/shadebell.html");
  try {
    const { html, files, warnings } = await buildSingle(input);
    await mkdir(dirname(resolve(output)), { recursive: true });
    await writeFile(output, html);
    for (const w of warnings) console.warn(`warning: ${w}`);
    console.log(`${relative(process.cwd(), resolve(output))}: ${files.length} modules, ${Math.round(Buffer.byteLength(html) / 1024)} KB`);
  } catch (err) {
    console.error(`Build failed: ${err.message}`);
    process.exit(1);
  }
}
