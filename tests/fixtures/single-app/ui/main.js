import def, { alpha as a, beta } from "./lib/values.js";
import * as all from "./lib/barrel.js";
import { default as shout, count, renamed, inner } from "./lib/barrel.js";
import Anon from './lib/anon.js'
import "./lib/side-effect.js";
import {
  even, // a comment, with "quotes" and import words
  odd,
} from "./lib/cycle-a.js";

const tricky = `import { no } from "./nope.js"; ${`nested ${"}"} ${beta}`} </script><!-- $&`;
const regex = /[/"'`]export default/g;
const ratio = (beta + 4) / 2 / 1;
const text = 'import x from "y"; </SCRIPT>';
const obj = { import: 1, export: 2, default: 3 };

const result = {
  a, beta, def: def(), names: Object.keys(all).sort(), shout: shout("hi"), count: count(), renamed, inner: inner.alpha,
  anon: new Anon().hello(), side: globalThis.sideEffect, even: even(10), odd: odd(7),
  tricky, regex: regex.source, ratio, text, obj: obj.import + obj.export + obj.default, self: this === undefined,
};
globalThis.fixtureResult = result;
if (globalThis.document) document.getElementById("out").textContent = `ran ${result.shout} ${result.even}`;
