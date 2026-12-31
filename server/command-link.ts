// The command `ducky` of the owner: a link in ~/.local/bin to the launcher that this Ducky
// wrote. Only Ducky's own link is ever replaced or removed. The setup uses this too, so it
// imports only what Node has.
import {
  lstatSync,
  mkdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

export type LinkState = { path: string; problem?: string; line?: string };

const path = "~/.local/bin/ducky";
const place = (home: string) => join(home, ".local/bin/ducky");

// Where Ducky keeps the command, beside its database.
export const commandFolder = (dbPath: string) =>
  resolve(dbPath.replace(/(\.sqlite)?$/, "-command"));

const anotherProgram =
  "Another program is at ~/.local/bin/ducky, so Ducky did not install its command. Move it, then restart Ducky.";
// Ducky knows only the PATH of the terminal of the last setup.
const notInPath =
  "Add this line to ~/.zshrc, then run npm run setup again in a new terminal, so that Ducky finds it too:";
const line = 'export PATH="$HOME/.local/bin:$PATH"';
const notWritten =
  "Ducky could not write ~/.local/bin/ducky. Check the permissions of this folder, then restart Ducky.";

function whatIsAt(file: string): "nothing" | "ours" | "another" {
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (!found) return "nothing";
  return found.isSymbolicLink() && readlinkSync(file).endsWith("-command/ducky")
    ? "ours"
    : "another";
}

// What the owner has to do. The setup can ask before Ducky made the link.
export function linkState(
  home: string,
  PATH = process.env.PATH ?? "",
): LinkState {
  const file = place(home);
  if (whatIsAt(file) === "another") return { path, problem: anotherProgram };
  const isFound = PATH.split(delimiter).some(
    (folder) => folder && resolve(folder) === dirname(file),
  );
  return isFound ? { path } : { path, problem: notInPath, line };
}

export function link(home: string, launcher: string, PATH?: string): LinkState {
  const file = place(home);
  try {
    if (whatIsAt(file) !== "another") {
      mkdirSync(dirname(file), { recursive: true });
      const draft = file + ".new";
      if (whatIsAt(draft) === "ours") rmSync(draft);
      symlinkSync(launcher, draft);
      renameSync(draft, file);
    }
    return linkState(home, PATH);
  } catch {
    return { path, problem: notWritten };
  }
}

export function unlink(home: string) {
  if (whatIsAt(place(home)) === "ours") rmSync(place(home));
}
