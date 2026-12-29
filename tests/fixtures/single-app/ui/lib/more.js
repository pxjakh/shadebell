const secret = 41;
export function count() { return secret + 1; }
function helper() {}
helper.tag = "helper";
const tag = helper.tag;
export { tag as helper };
export default function shout(s) { return s.toUpperCase() + "!"; }
export async function later() { return 1; }
export class Thing {}
