// What the service layer and `setup.mjs` share. It imports only what Node has, because
// `setup.mjs` loads it before `npm ci` and on an old Node.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const numbers = (text) =>
  (String(text).match(/\d+(\.\d+)*/) || ["0"])[0].split(".").map(Number);

export function isFrom(version, least) {
  const [have, need] = [numbers(version), numbers(least)];
  for (let i = 0; i < need.length; i++) {
    const more = (have[i] || 0) - need[i];
    if (more) return more > 0;
  }
  return true;
}

// A file that is not complete never takes the place of the other one.
export function writeFile(file, text, check = () => {}) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const draft = file + ".new";
  try {
    writeFileSync(draft, text, { mode: 0o600 });
    check(draft);
    renameSync(draft, file);
  } finally {
    rmSync(draft, { force: true });
  }
}
