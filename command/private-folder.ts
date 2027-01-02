import { chmodSync, lstatSync, mkdirSync } from "node:fs";

// Makes a folder of Ducky that only this account can open. A link in its place is refused.
export function openPrivate(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const found = lstatSync(path);
  if (!found.isDirectory() || found.uid !== process.getuid!()) throw Error();
  chmodSync(path, 0o700);
}

// A path that goes between double quotes in a shell.
export function quoted(path: string) {
  if (/["$`\\\r\n]/.test(path)) throw Error();
  return path;
}
