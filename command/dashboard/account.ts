// Says if the other end of a connection is a program of this account. Another account of the
// computer reaches the port of the page too, and no browser check can stop it.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { type Socket } from "node:net";

type Ends = { theirs: number; ours: number };

// As Linux writes 127.0.0.1 and a port.
const inTable = (port: number) =>
  "0100007F:" + port.toString(16).toUpperCase().padStart(4, "0");

// A row is: its number, the local end, the other end, the state, two queues, the timer, the
// retries and the account.
export function isInTable(table: string, { ours, theirs }: Ends, uid: number) {
  return table.split("\n").some((line) => {
    const parts = line.trim().split(/\s+/);
    return (
      parts[1] === inTable(theirs) &&
      parts[2] === inTable(ours) &&
      parts[7] === String(uid)
    );
  });
}

// The other way around is the dashboard itself, which proves nothing.
export const isInList = (list: string, { ours, theirs }: Ends) =>
  list.split("\n").includes(`n127.0.0.1:${theirs}->127.0.0.1:${ours}`);

// It ends with 1 when it finds nothing, and writes warnings that say nothing here.
const lsof = (uid: number, port: number) =>
  new Promise<string>((resolve) => {
    execFile(
      "/usr/sbin/lsof",
      [
        ...["-nP", "-a", "-u", String(uid)],
        ...[`-iTCP@127.0.0.1:${port}`, "-Fn"],
      ],
      { timeout: 5000 },
      (_, stdout) => resolve(stdout),
    );
  });

export type Look = (ends: Ends, uid: number) => Promise<boolean>;

const looks: Partial<Record<NodeJS.Platform, Look>> = {
  linux: async (ends, uid) =>
    isInTable(await readFile("/proc/net/tcp", "utf8"), ends, uid),
  darwin: async (ends, uid) => isInList(await lsof(uid, ends.theirs), ends),
};

export type IsOwn = (socket: Socket) => Promise<boolean>;

// Asks once for each connection. Nothing known is a refusal.
export function createAccount({
  look = looks[process.platform],
  uid = process.getuid!(),
}: { look?: Look; uid?: number } = {}) {
  const known = new WeakMap<Socket, Promise<boolean>>();
  return (socket: Socket) => {
    const { localPort: ours, remotePort: theirs } = socket;
    const answer =
      known.get(socket) ??
      (look && ours && theirs
        ? look({ ours, theirs }, uid).catch(() => false)
        : Promise.resolve(false));
    known.set(socket, answer);
    return answer;
  };
}
