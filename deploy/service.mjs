// The services of the account, whatever the system: launchd on a Mac, systemd on Linux. It
// takes any label and program. `setup.mjs` loads it before `npm ci` and on an old Node, so it
// and what it imports use only what Node has.
import { launchd } from "./launchd.mjs";
import { systemd } from "./systemd.mjs";

const managers = new Map([
  ["darwin", launchd],
  ["linux", systemd],
]);

export const managerOf = (platform) => managers.get(platform);
export const manager = managerOf(process.platform);
