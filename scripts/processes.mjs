import { execFileSync } from "node:child_process";

export const processes = () =>
  execFileSync("ps", ["-Aww", "-o", "pid=,ppid=,args="], {
    encoding: "utf8",
    maxBuffer: Infinity,
  })
    .split("\n")
    .map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, parent, command]) => ({
      pid: Number(pid),
      parent: Number(parent),
      command,
    }));

// Also stops what ignores the other signals, and what the process started.
export function stopTree(pid) {
  const all = processes();
  const tree = [pid];
  for (const id of tree)
    for (const { pid, parent } of all) if (parent === id) tree.push(pid);
  for (const id of tree.reverse())
    try {
      process.kill(id, "SIGKILL");
    } catch {
      // It ended meanwhile.
    }
}

// Only CI has a limit for a test file or a proof.
export const limit = Number(process.env.DUCKY_FILE_SECONDS) || 0;
export const tooLong = (name) =>
  `${name} did not end after ${limit} s, so it was stopped.`;
