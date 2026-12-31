// What this computer keeps to run agents for a Ducky. Only its account can read it.
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { type Saved } from "../server/relay/computer.ts";
import { long } from "../server/relay/pairing.ts";
import { pairingId, relayKind, relayUrl } from "../shared/schema/relay.ts";

export const label = "local.ducky.computer";

const own = { recursive: true, mode: 0o700 };

export function filesIn(home = homedir()) {
  const folder = join(home, ".ducky-computer");
  const at = (name: string) => join(folder, name);
  return {
    folder,
    pairing: at("pairing.json"),
    log: at("log.txt"),
    oldLog: at("log.old.txt"),
    // What the program prints, only after a failure.
    service: at("service.log"),
    app: at("app"),
  };
}

export type Files = ReturnType<typeof filesIn>;

const isNone = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT";

// The text of a file that can be gone.
export function textOf(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (isNone(error)) return;
    throw error;
  }
}

const saved: z.ZodType<Saved> = z.object({
  ...{ url: relayUrl, address: long, id: pairingId, secret: long },
  ...{ door: z.string().min(1), kind: relayKind, ducky: z.string().min(1) },
});

// Throws for a file that nobody can use.
export function readPairing({ pairing }: Files) {
  const text = textOf(pairing);
  return text === undefined ? undefined : saved.parse(JSON.parse(text));
}

export function savePairing({ folder, pairing }: Files, value: Saved) {
  mkdirSync(folder, own);
  // It can be there from before, with other rights.
  chmodSync(folder, 0o700);
  const draft = pairing + ".new";
  try {
    writeFileSync(draft, JSON.stringify(value), { mode: 0o600 });
    renameSync(draft, pairing);
  } finally {
    rmSync(draft, { force: true });
  }
}

const mostBytes = 1_000_000;
const hour = 3_600_000;

// The log for the owner. It has the names of programs, and never what they get.
export function openLog(
  { folder, log, oldLog }: Files,
  now: () => number = Date.now,
) {
  // How often each program started again in this hour.
  const more = new Map<string, number>();
  let current = hourOf();

  function hourOf() {
    return Math.floor(now() / hour);
  }

  function write(text: string) {
    try {
      mkdirSync(folder, own);
      const { size } = statSync(log, { throwIfNoEntry: false }) ?? { size: 0 };
      if (size > mostBytes) renameSync(log, oldLog);
      const time = new Date(now()).toISOString();
      appendFileSync(log, `${time} ${text}\n`, { mode: 0o600 });
    } catch {
      // A full disk must not end the work of an agent.
    }
  }

  // Says how often each program started in the hour that is over.
  function flush() {
    for (const [name, times] of more)
      if (times)
        write(
          `started ${name} ${times} ${times === 1 ? "time" : "times"} more`,
        );
    more.clear();
    current = hourOf();
  }

  // Also without a new line, so that the last hour is not left out.
  function look() {
    if (hourOf() !== current) flush();
  }

  return {
    ...{ flush, look },
    note(text: string) {
      look();
      write(text);
    },
    started(name: string) {
      look();
      const times = more.get(name);
      more.set(name, times === undefined ? 0 : times + 1);
      if (times === undefined) write("started " + name);
    },
  };
}

export type Log = ReturnType<typeof openLog>;
