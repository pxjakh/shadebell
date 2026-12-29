// Small DOM and wording helpers. Text always goes in as text nodes, never as markup.
const SVG_NS = "http://www.w3.org/2000/svg";

function fill(node, props, children) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "style") for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v);
    else if (key === "data") for (const [k, v] of Object.entries(value)) node.dataset[k] = v;
    else if (key === "value" || key === "checked" || key === "selected") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  add(node, children);
  return node;
}

export function add(node, children) {
  for (const child of [children].flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

export const h = (tag, props, ...children) => fill(document.createElement(tag), props, children);
export const svg = (tag, props, ...children) => fill(document.createElementNS(SVG_NS, tag), props, children);
export const byId = (id) => document.getElementById(id);
export const replace = (node, ...children) => { node.replaceChildren(); return add(node, children); };

export const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;
export const whole = (n) => Math.round(n).toLocaleString("en-GB");
export const hours = (n) => (Math.round(n * 10) / 10).toLocaleString("en-GB");
export const deg = (c) => `${Math.round(c)}°`;
export const deg1 = (c) => `${c.toFixed(1)} °C`;
export const signed = (c) => {
  const r = Math.round(c * 10) / 10;
  return r > 0 ? `+${r.toFixed(1)}` : r < 0 ? `−${Math.abs(r).toFixed(1)}` : "0";
};
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const shortClass = (name) => name.replace(/^(class|grade|year)\s+(?=\S)/i, "");
/** "Physical Education" -> "Physical E.", for places with room for about twelve letters. */
export const shortSubject = (name) => {
  const words = name.split(" ");
  if (name.length <= 11 || words.length < 2) return name;
  return `${words.slice(0, -1).join(" ")} ${words.at(-1)[0] ?? ""}.`;
};
export const longDate = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${d} ${months[m - 1]} ${y}`;
};
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Lets the browser paint before heavy work. Also works in a hidden tab, where frames stop. */
export const nextFrame = () =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 80);
    requestAnimationFrame(() => setTimeout(() => { clearTimeout(timer); resolve(); }, 0));
  });
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Display steps: the four NWS lines, plus ShadeBell's own "severe" line inside the Danger band. */
export function heatStep(feelsC, settings) {
  if (feelsC >= settings.severeLimitC) return "h4";
  if (feelsC >= 39.4) return "h3";
  if (feelsC >= 32.2) return "h2";
  if (feelsC >= 26.7) return "h1";
  return "h0";
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = h("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
