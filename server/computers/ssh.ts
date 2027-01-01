import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";

// How Ducky reaches another computer with SSH. The text of the helper goes in as the first line, so the
// remote command never changes and nothing is installed there.

export const helper = () =>
  readFileSync(new URL("helper.py", import.meta.url), "utf8");

export const python = [
  ...["python3", "-I", "-u", "-c"],
  "import sys,json;exec(json.loads(sys.stdin.readline()))",
];

const remote = `exec ${python.slice(0, -1).join(" ")} '${python.at(-1)}'`;

export const sshArguments = (ssh: string) => [
  "-T",
  ...[
    "BatchMode=yes",
    "ConnectTimeout=5",
    "ServerAliveInterval=5",
    "ServerAliveCountMax=2",
    "StrictHostKeyChecking=yes",
    "ForwardAgent=no",
    "ClearAllForwardings=yes",
    "ControlMaster=no",
    "ControlPath=none",
  ].flatMap((option) => ["-o", option]),
  ...["--", ssh, remote],
];

export type Child = Pick<
  ChildProcessWithoutNullStreams,
  "kill" | "on" | "stderr" | "stdin" | "stdout"
>;

export const startSsh = (ssh: string): Child =>
  spawn("ssh", sshArguments(ssh), { stdio: "pipe" });

// Why a computer cannot be used now. `reasonText` in `words.ts` says it to the owner.
export type Reason =
  | "host-key"
  | "python"
  | "sign-in"
  | "silent"
  | "ssh"
  | "unreachable"
  // Only for a computer that joined.
  | "asleep"
  | "old"
  | "relay"
  | "unpaired";

// SSH ends with 255 for its own failures, and else with the code of the remote command.
export function reasonIn(code: number | null, said: string): Reason {
  if (/host key verification failed|identification has changed/i.test(said))
    return "host-key";
  if (/permission denied|too many authentication failures/i.test(said))
    return "sign-in";
  if (code === 127 || (code !== 255 && /python3?: .*not found/i.test(said)))
    return "python";
  if (/resolve hostname|timed out|refused|no route|unreachable/i.test(said))
    return "unreachable";
  return "silent";
}
