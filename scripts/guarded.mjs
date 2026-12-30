// Runs a command under a guard, which stops everything that it leaves.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import { root } from "./git.mjs";
import { say } from "./say.mjs";

// The time that a full run can work, in seconds. Only a test makes it shorter.
export const longest = 1800;
export const limit = Math.min(
  Number(process.env.DUCKY_RUN_SECONDS) || longest,
  longest,
);

export const duration = (seconds) =>
  seconds < 60 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`;

// `hold` gets the number of the process that has the place in the queue: the guard before
// the command starts, and this one again after everything ended. Without `seconds`, the
// command has no limit. Sets the exit code of this process, and gives how it ended:
// "ended", "stopped" by a signal, "late", or "lost" when the guard itself was killed.
export async function guarded({ command, args, env, seconds, hold }) {
  const guard = spawn(
    process.execPath,
    [fileURLToPath(new URL("./guard.mjs", import.meta.url))],
    {
      cwd: root,
      env,
      // Ctrl-C reaches only the runner, which then asks the guard.
      detached: true,
      stdio: ["inherit", "inherit", "inherit", "ipc"],
    },
  );
  // After its end, the guard cannot get a message.
  const send = (message) => guard.send(message, () => {});
  let last;
  guard.on("message", (message) => {
    last = message;
    hold(process.pid);
    guard.disconnect();
  });
  const gone = once(guard, "exit");
  let stopped;
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const stop = (signal) => {
    stopped ??= signal;
    send({ stop: true });
  };
  for (const signal of signals) process.on(signal, stop);
  await hold(guard.pid);
  send({ start: { command, args, id: randomUUID(), seconds } });
  await gone;
  for (const signal of signals) process.off(signal, stop);

  const { code, signal, late, left } = last ?? {};
  if (left) say(`${left} processes did not end.`);
  const give = (end, exitCode) => {
    process.exitCode = exitCode;
    return { code, signal, end, left };
  };
  if (stopped) return give("stopped", 128 + constants.signals[stopped]);
  if (!last) {
    say("lost its guard, so some tests can still run.");
    return give("lost", 1);
  }
  if (late) {
    say(`stopped after ${duration(seconds)}, with everything that it started.`);
    return give("late", 124);
  }
  return give("ended", code ?? 128 + constants.signals[signal]);
}

// What the queue and the reuse keep of a run.
export const resultOf = ({ code, signal, end }) => {
  if (end !== "ended" || signal) return "stopped";
  return code ? "failed" : "passed";
};
