// Where the service can be asked: two sockets that only this account can open. The service,
// the command and the dashboard find them here.
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, rmSync } from "node:fs";
import { type Server } from "node:http";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { openPrivate } from "./private-folder.ts";

export type DoorName = "command" | "dashboard";
export type Doors = Record<DoorName, string>;

// The system refuses a longer path of a socket.
const longest = 100;

const inFolder = (folder: string): Doors => ({
  command: join(folder, "command.sock"),
  dashboard: join(folder, "dashboard.sock"),
});

// `database` can begin with `~/`, as in the settings of the service.
export function doorsOf(
  database = "~/.ducky/projects.sqlite",
  home = homedir(),
): Doors {
  const path = resolve(database.replace(/^~\//, () => home + "/"));
  const doors = inFolder(path + "-door");
  if (Buffer.byteLength(doors.dashboard) <= longest) return doors;
  const hash = createHash("sha256").update(path).digest("hex").slice(0, 16);
  // Not the folder of TMPDIR, which a terminal and a service can have different.
  return inFolder(`/tmp/ducky-${process.getuid!()}-${hash}`);
}

export const beside = (door: string) => inFolder(dirname(door));

const folderOf = (door: string) =>
  lstatSync(dirname(door), { throwIfNoEntry: false });

// Only then is the other end a program of this account. Nobody else can replace its folder.
export function isOwn(door: string) {
  const found = folderOf(door);
  return !!found?.isDirectory() && found.uid === process.getuid!();
}

// Another account can make a folder with this name among the temporary ones.
export const isTaken = (door: string) => !!folderOf(door) && !isOwn(door);

const answers = (path: string) =>
  new Promise<boolean>((done) => {
    const socket = connect(path);
    socket.on("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.on("error", () => done(false));
  });

export const inUse =
  "Another Ducky already uses this database. Stop it, or set DUCKY_DB to another file.";

// Opens every door, or none. What a service that stopped left is removed.
export async function openDoors(
  doors: Doors,
  servers: Record<DoorName, Server>,
) {
  openPrivate(dirname(doors.command));
  const names = Object.keys(doors) as DoorName[];
  for (const name of names) if (await answers(doors[name])) throw Error(inUse);
  for (const name of names) {
    rmSync(doors[name], { force: true });
    await new Promise<void>((done, fail) => {
      servers[name].once("error", fail);
      servers[name].listen(doors[name], () => {
        servers[name].off("error", fail);
        done();
      });
    });
    chmodSync(doors[name], 0o600);
  }
}
