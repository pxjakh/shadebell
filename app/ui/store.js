// Keeps the school on this device. Storage may be blocked, full or damaged; the app carries on without it.
import { validateSchool } from "../engine/validate.js";

const KEY = "shadebell.v1";

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { saved: null, problem: "" };
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") throw new Error("not an object");
    if (saved.school !== undefined && saved.school !== null && !validateSchool(saved.school).ok) {
      return { saved: { ...saved, school: null }, problem: "The school saved on this device could not be read, so a sample is shown." };
    }
    return { saved, problem: "" };
  } catch {
    return { saved: null, problem: "Nothing saved on this device could be read, so a sample is shown." };
  }
}

export function save(value) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
