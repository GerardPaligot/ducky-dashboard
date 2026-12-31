// Finds the command of Orca on this Linux computer. `setup.mjs` reads it before `npm ci` and on
// an old Node, so it imports only what Node has and files that do the same.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { find } from "../../deploy/basics.mjs";
import { places, screenReader } from "./places.mjs";

// Its whole path, or undefined. `orca` is often the screen reader of GNOME, and never counts.
export function findOrca() {
  const own = process.env.ORCA_CLI_COMMAND;
  const names = own
    ? [own]
    : [
        "orca-ide",
        ...places.linux.paths.map((path) => resolve(homedir(), path)),
        "orca",
      ];
  return names
    .map(find)
    .find((path) => path && realpathSync(path) !== screenReader);
}
