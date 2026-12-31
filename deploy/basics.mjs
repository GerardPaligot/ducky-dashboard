// What the service layer and `setup.mjs` share. It imports only what Node has, because
// `setup.mjs` loads it before `npm ci` and on an old Node.
import {
  accessSync,
  constants,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";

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

// The full path of a program, or undefined.
export function find(name) {
  const places = name.includes("/")
    ? [name]
    : (process.env.PATH || "")
        .split(delimiter)
        .filter((folder) => folder)
        .map((folder) => join(folder, name));
  return places.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch (error) {
      return false;
    }
  });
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
