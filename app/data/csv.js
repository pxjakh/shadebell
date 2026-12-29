// Minimal CSV reader and writer (RFC 4180 quoting). No type conversion, no formula handling.

/**
 * Text to an array of rows of strings. Handles quotes, doubled quotes, line breaks inside quotes,
 * CRLF or LF, and a leading byte-order mark. Blank lines are skipped.
 * With lineNumbers, rows are { line, cells } so messages can point at the file.
 */
export function parseCsv(text, { delimiter = ",", lineNumbers = false } = {}) {
  const rows = [];
  let cells = [];
  let cell = "";
  let quoted = false; // inside quotes
  let wasQuoted = false; // this cell had quotes
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    if (cells.length || cell || wasQuoted) {
      cells.push(cell);
      rows.push(lineNumbers ? { line: rowLine, cells } : cells);
    }
    cells = [];
    cell = "";
    wasQuoted = false;
  };
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") line++;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "" && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
      wasQuoted = false;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        line++;
      }
      endRow();
      rowLine = line;
    } else cell += ch;
  }
  if (quoted) throw new SyntaxError(`A quoted cell that starts on or after line ${rowLine} is never closed. Check for a stray " mark.`);
  endRow();
  return rows;
}

export function toCsv(rows) {
  const quote = (v) => (/[",;\r\n\t]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((row) => row.map((v) => quote(String(v))).join(",") + "\r\n").join("");
}
