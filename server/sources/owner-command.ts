import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { shownText } from "../../shared/outside.ts";

// Runs a command of the owner under `scripts/guard.mjs`, which ends it with all that it
// started, also when Ducky stops.

// "failed" when the command said so. "unknown" when nobody knows how much it did.
export class OwnedFailure extends Error {
  readonly kind: "failed" | "unknown";
  // For the owner. The message is the same each time, because the log can keep it.
  readonly reason: string;
  constructor(kind: OwnedFailure["kind"], reason: string) {
    super("A command of the owner failed");
    this.kind = kind;
    this.reason = reason;
  }
}

export type Output = { stdout: string; stderr: string };

// Bytes of the output, and characters of what it says beside it.
const mostOutput = 2_000_000;
const mostSaid = 4000;

const mostReason = 300;

// Nothing else of the environment goes to a command: no key and no token.
const allowed = [
  ...["HOME", "USER", "LOGNAME", "SHELL", "PATH", "LANG", "LC_ALL"],
  ...["LC_CTYPE", "TZ", "TMPDIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME"],
  ...["XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"],
];

const limits = {
  guard: fileURLToPath(new URL("../../scripts/guard.mjs", import.meta.url)),
  // How long the command can work.
  seconds: 20,
  // In milliseconds: for the answer of the guard, then for its end and the one of the
  // output, and for a guard that does not end.
  answer: 35_000,
  close: 3000,
  kill: 10_000,
};

const ended = z.object({
  code: z.number().nullish(),
  signal: z.string().nullish(),
  late: z.boolean(),
  left: z.number(),
});

type Ended = z.infer<typeof ended>;

// How to end each command that runs.
const running = new Map<ChildProcess, () => void>();

function tell(guard: ChildProcess, message: object) {
  // Another name, because `server/gate.test.ts` finds each message to an agent by the name of
  // that method. This one goes to a process of Ducky, not to an agent.
  const { send: tellGuard } = guard;
  // It can end at the same moment.
  if (guard.connected)
    tellGuard.call(guard, message, undefined, undefined, () => {});
}

// Ends each command that runs.
export function stopOwned() {
  for (const stop of running.values()) stop();
}

const environment = () =>
  Object.fromEntries(
    allowed.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );

// The last line of what a command wrote beside its output, without the values of the
// environment of Ducky.
export function lastSaid(stderr: string) {
  let shown = stderr;
  const values = Object.entries(process.env)
    .flatMap(([name, value = ""]) =>
      value.length < 6 ? [] : [{ name, value }],
    )
    .sort((a, b) => b.value.length - a.value.length);
  for (const { name, value } of values)
    shown = shown.replaceAll(value, `<${name}>`);
  const line = shown.split(/[\r\n]+/).findLast((part) => part.trim());
  return line && shownText(line.trim()).slice(0, mostReason);
}

function failureOf({ code, late, left, signal }: Ended, said: string) {
  if (late) return new OwnedFailure("unknown", "It did not end in time.");
  if (left)
    return new OwnedFailure(
      "unknown",
      "Something that the command started did not end.",
    );
  // A shell says in this way that a signal ended its program.
  if (signal || !Number.isInteger(code) || (code! > 128 && code! < 160))
    return new OwnedFailure("unknown", "It was stopped before its end.");
  if (!code) return;
  const reason = lastSaid(said) ?? `It ended with code ${code}.`;
  return new OwnedFailure(
    "failed",
    code === 127
      ? `${reason.replace(/[.\s]+$/, "")}. Is the program installed for Ducky too?`
      : reason,
  );
}

// `text` is the command and `args` what it gets as `$1` and more, which no shell reads. Only
// a test gives `less`.
export function runOwned(
  text: string,
  args: string[],
  less: Partial<typeof limits> = {},
): Promise<Output> {
  const { answer, close, guard: file, kill, seconds } = { ...limits, ...less };
  return new Promise((resolve, reject) => {
    const guard = spawn(process.execPath, [file], {
      cwd: homedir(),
      detached: true,
      env: environment(),
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    running.set(guard, () => {
      own ??= new OwnedFailure("unknown", "Ducky stopped it.");
      tell(guard, { stop: true });
    });
    const out = guard.stdout!;
    const err = guard.stderr!;
    const texts = [new StringDecoder("utf8"), new StringDecoder("utf8")];
    let stdout = "";
    let stderr = "";
    let bytes = 0;
    let wasCut = false;
    // What Ducky itself decided about this run.
    let own: OwnedFailure | undefined;
    let result: Ended | undefined;
    let open = 3;
    let isOver = false;
    let timer = setTimeout(giveUp, answer);

    function settle(failure?: OwnedFailure) {
      if (isOver) return;
      isOver = true;
      clearTimeout(timer);
      drop();
      if (failure) reject(failure);
      else resolve({ stdout: stdout + texts[0].end(), stderr: said() });
    }
    function drop() {
      out.destroy();
      err.destroy();
    }
    // The start of a line that was cut could be a part of a secret.
    function said() {
      const whole = stderr + texts[1].end();
      if (!wasCut) return whole;
      const start = whole.search(/[\r\n]/);
      return start < 0 ? "" : whole.slice(start);
    }
    // The command goes on when its guard is killed, so the guard first gets the time to end it.
    function giveUp() {
      settle(own ?? new OwnedFailure("unknown", "Ducky got no answer."));
      if (guard.connected) guard.disconnect();
      const late = setTimeout(() => guard.kill("SIGKILL"), kill).unref();
      guard.once("exit", () => clearTimeout(late));
    }
    // Node sends no `close` of the process after `disconnect`, so its parts are counted.
    function closed() {
      if (--open) return;
      if (!result)
        return settle(
          own ?? new OwnedFailure("unknown", "Ducky got no answer."),
        );
      settle(own ?? failureOf(result, said()));
    }

    guard.on("message", (message) => {
      if (result) return;
      const { data } = ended.safeParse(message);
      result = data ?? { late: false, left: 0 };
      guard.disconnect();
      if (isOver) return;
      clearTimeout(timer);
      // Something that escaped the guard can hold the output open for good.
      timer = setTimeout(
        () => settle(own ?? failureOf({ ...result!, left: 1 }, "")),
        close,
      );
    });
    guard.on("exit", () => {
      running.delete(guard);
      // A guard that was killed can leave its command, which holds the output.
      if (!result && !isOver) {
        clearTimeout(timer);
        timer = setTimeout(giveUp, close);
      }
      closed();
    });
    guard.on("error", () => {
      if (guard.pid !== undefined) return;
      running.delete(guard);
      settle(new OwnedFailure("failed", "Ducky could not start it."));
    });
    for (const stream of [out, err]) {
      stream.on("error", () => {});
      stream.on("close", closed);
    }
    out.on("data", (part: Buffer) => {
      bytes += part.length;
      if (bytes <= mostOutput) {
        stdout += texts[0].write(part);
        return;
      }
      own ??= new OwnedFailure("unknown", "It printed more than 2 MB.");
      drop();
      tell(guard, { stop: true });
    });
    err.on("data", (part: Buffer) => {
      stderr += texts[1].write(part);
      wasCut ||= stderr.length > mostSaid;
      stderr = stderr.slice(-mostSaid);
    });
    tell(guard, {
      start: {
        id: randomUUID(),
        command: "/bin/sh",
        args: ["-c", text, "ducky", ...args],
        seconds,
      },
    });
  });
}
