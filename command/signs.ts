// Which agent runs this command, from the variables that its tool gives it. A bot can remove
// its own, so those of the programs that started the command count too.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { agentServices } from "../services/index.ts";
import { type Caller, type Signs } from "../shared/caller.ts";

type Variables = Record<string, string>;

export type Seen = {
  // Those of the command first, then those of each parent.
  seen: Variables[];
  // False when the chain of the parents could not be read to its end.
  complete: boolean;
};

// Claude Code and Codex. The owner can use them in a plain terminal, without an agent tool.
const inAgent = ["CLAUDECODE", "CODEX_THREAD_ID"];

const names = [
  ...agentServices().flatMap(({ caller }) => [
    ...[caller.id, caller.sign],
    ...(caller.terminal ? [caller.terminal] : []),
  ]),
  ...inAgent,
];

export function signsOf({ complete, seen }: Seen): Signs {
  const agents = new Map<string, Caller>();
  // Not only the nearest, because a bot can set another one. The farthest is the last, because
  // it is the one that a bot cannot change.
  for (const variables of seen)
    for (const { caller, id: tool } of agentServices()) {
      const id = variables[caller.id];
      if (!id) continue;
      agents.delete(`${tool}:${id}`);
      agents.set(`${tool}:${id}`, { tool, id });
    }
  const has = (name: string) => seen.some((variables) => name in variables);
  const isAgent = inAgent.some(has);
  const unclear =
    !agents.size &&
    (agentServices().some(({ caller }) => has(caller.sign)) ||
      (!complete && isAgent));
  const terminal =
    !agents.size && !unclear && isAgent
      ? agentServices().find(
          ({ caller }) => caller.terminal && has(caller.terminal),
        )?.id
      : undefined;
  return {
    ...{ agents: [...agents.values()], unclear },
    ...(terminal && { terminal }),
  };
}

// Only the names above, so that no other value can leave.
const known = (valueOf: (name: string) => string | undefined): Variables =>
  Object.fromEntries(
    names.flatMap((name) => {
      const value = valueOf(name);
      return value === undefined ? [] : [[name, value]];
    }),
  );

const mostParents = 40;

// The parents of a process, up to the first one of the computer.
export function parentsIn(
  first: number,
  parentOf: (pid: number) => number | undefined,
) {
  const pids: number[] = [];
  let pid: number | undefined = first;
  while (pid && pids.length < mostParents) {
    pids.push(pid);
    if (pid === 1) return { pids, complete: true };
    pid = parentOf(pid);
  }
  return { pids, complete: false };
}

function onLinux(): Seen {
  const read = (pid: number, file: string) => {
    try {
      return readFileSync(`/proc/${pid}/${file}`, "utf8");
    } catch {
      return undefined;
    }
  };
  const { complete, pids } = parentsIn(process.ppid, (pid) =>
    Number(/^PPid:\t(\d+)$/m.exec(read(pid, "status") ?? "")?.[1] ?? 0),
  );
  // Those of systemd and of another account are always refused.
  const seen = pids.map((pid) => {
    const lines = (read(pid, "environ") ?? "").split("\0");
    return known((name) =>
      lines.find((l) => l.startsWith(name + "="))?.slice(name.length + 1),
    );
  });
  return { seen, complete };
}

// The variables in the output of `ps -E`, which has them after the command, with spaces.
export const variablesIn = (text: string) =>
  known((name) => RegExp(` ${name}=(\\S*)`).exec(text)?.[1]);

// The parent of each process, in the output of `ps -axo pid=,ppid=`.
export const tableIn = (text: string) =>
  new Map(
    text
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))
      .map(([pid, parent]) => [pid, parent] as const),
  );

async function onMac(): Promise<Seen> {
  const signal = AbortSignal.timeout(2000);
  const ps = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)("/bin/ps", args, {
      ...{ signal, maxBuffer: 8 * 1024 * 1024 },
    });
    return stdout;
  };
  const table = tableIn(await ps("-axo", "pid=,ppid="));
  const { complete, pids } = parentsIn(process.ppid, (pid) => table.get(pid));
  const found = await Promise.allSettled(
    pids.map((pid) => ps("-Eww", "-o", "command=", "-p", String(pid))),
  );
  return {
    seen: found.flatMap((f) =>
      f.status === "fulfilled" ? [variablesIn(f.value)] : [],
    ),
    complete: complete && found.every((f) => f.status === "fulfilled"),
  };
}

export async function signsHere(): Promise<Signs> {
  const unread: Seen = { seen: [], complete: false };
  const reads: Partial<Record<NodeJS.Platform, () => Seen | Promise<Seen>>> = {
    linux: onLinux,
    darwin: onMac,
  };
  let around = unread;
  try {
    around = (await reads[process.platform]?.()) ?? unread;
  } catch {
    // Nothing of the failure leaves, because it can have the variables.
  }
  const own = known((name) => process.env[name]);
  return signsOf({ ...around, seen: [own, ...around.seen] });
}
