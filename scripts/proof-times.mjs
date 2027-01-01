// How long each proof took the last time on this computer, so a run starts the longest
// first. CI has none of these times.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shared } from "./git.mjs";

const fileOf = (folder) => join(folder, "proof-times.json");

export function readTimes(folder = shared()) {
  try {
    return JSON.parse(readFileSync(fileOf(folder), "utf8"));
  } catch {
    // No proof ran here yet.
    return {};
  }
}

// Several runs can end together, so each one writes a whole file.
export function keepTimes(times, folder = shared()) {
  if (!folder || !Object.keys(times).length) return;
  mkdirSync(folder, { recursive: true });
  const next = `${fileOf(folder)}.${process.pid}`;
  writeFileSync(next, JSON.stringify({ ...readTimes(folder), ...times }));
  renameSync(next, fileOf(folder));
}

// One without a time could be the longest, so it starts first, the largest file before.
export const longestFirst = (names, times, sizeOf) =>
  names.toSorted(
    (a, b) =>
      (times[b] ?? Infinity) - (times[a] ?? Infinity) || sizeOf(b) - sizeOf(a),
  );
