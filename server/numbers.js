// Each recording's number in its cabin (1, 2, 3 …), shown in the portal. It is given once, when the
// recording's first piece arrives, and never changes. The number of a deleted recording is not used again.
// Kept in system_logs/numbers.csv, one line per recording (number,path). Lines are only ever added.
import fs from 'node:fs';

let file = null;
let byPath = new Map(); // Cabin_18/30-12-2026/09-00-04.webm → 57
let last = new Map();   // Cabin_18 → the last number given

const cabinOf = (rel) => rel.split('/')[0];
export const numberOf = (rel) => byPath.get(rel) ?? null;

function keep(rel, n) {
  byPath.set(rel, n);
  last.set(cabinOf(rel), Math.max(last.get(cabinOf(rel)) || 0, n));
}

function add(entries) {
  if (!entries.length) return;
  // The line break comes first, so a line cut short by a power cut cannot spoil the next one
  fs.appendFileSync(file, entries.map(([rel, n]) => `\n${n},${rel}`).join(''), { flush: true });
  for (const [rel, n] of entries) keep(rel, n);
}

// Numbers already in memory are kept: when the recordings folder is changed, they move to the new one
export function open(path) {
  file = null; // a list that cannot be read: no number is given, rather than a wrong one
  let text = '';
  try { text = fs.readFileSync(path, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const before = byPath;
  byPath = new Map();
  last = new Map();
  for (const line of text.split('\n')) {
    const [, n, rel] = /^(\d+),(.+\.webm)$/.exec(line) || [];
    if (n) keep(rel, Number(n));
  }
  file = path;
  add([...before].filter(([rel]) => !byPath.has(rel)));
}

// Gives the next numbers of their cabin to the recordings that have none, in the order received
export function give(rels) {
  if (!file) return;
  const next = new Map(last);
  add(rels.filter((rel) => !byPath.has(rel)).map((rel) => {
    const n = (next.get(cabinOf(rel)) || 0) + 1;
    next.set(cabinOf(rel), n);
    return [rel, n];
  }));
}
