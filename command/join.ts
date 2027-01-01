// Lets this computer run agents for a Ducky, and ends that.
import { execFile } from "node:child_process";
import { cpSync, renameSync, rmSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, join as path } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type Manager, manager } from "../deploy/service.mjs";
import { pathFor } from "../deploy/services.mjs";
import {
  join as pair,
  NotJoined,
  stay,
  type Saved,
} from "../server/relay/computer.ts";
import { WrongLink } from "../server/relay/link.ts";
import { type Times } from "../server/relay/times.ts";
import { agentServices } from "../services/index.ts";
import { filesIn, label, readPairing, savePairing } from "./joined-files.ts";
import { Failed } from "./service.ts";

const execute = promisify(execFile);

export type Parts = {
  // Undefined when the owner is not at the keyboard.
  terminal?: {
    say(text: string): void;
    ask(question: string): Promise<string>;
  };
  manager: Manager | undefined;
  home: string;
  env: NodeJS.ProcessEnv;
  platform: string;
  // How long a computer looks if Ducky knows it, after a lost answer.
  patience: number;
  times?: Partial<Times>;
};

const terminalHere = (): Parts["terminal"] => {
  const { stdin: input, stdout: output } = process;
  if (!input.isTTY || !output.isTTY) return;
  return {
    say: (text) => void output.write(text + "\n"),
    async ask(question) {
      const lines = createInterface({ input, output });
      // Ctrl-D and Ctrl-C are no answer.
      const gone = new Promise<string>((resolve) =>
        lines.once("close", () => resolve("")),
      );
      try {
        return await Promise.race([lines.question(question), gone]);
      } finally {
        lines.close();
      }
    },
  };
};

export const partsHere = (): Parts => ({
  terminal: terminalHere(),
  ...{ manager, home: homedir(), env: process.env },
  ...{ platform: process.platform, patience: 15_000 },
});

const nothing = "Nothing changed.";

// An agent must not join or leave by itself.
function terminalOf({ env, terminal }: Parts) {
  if (!terminal || env.DUCKY_KEY_FILE)
    throw new Failed(2, "Only you can do this, in a terminal.");
  return terminal;
}

const works = (env: NodeJS.ProcessEnv, program: string, ...args: string[]) =>
  execute(program, args, { env, timeout: 30_000 }).then(
    () => true,
    () => false,
  );

async function checkPrograms({ env, platform }: Parts) {
  // Without them, the two programs open a window in place of an answer.
  if (platform === "darwin" && !(await works(env, "xcode-select", "-p")))
    throw new Failed(
      1,
      `The command line tools of Apple are missing. Run xcode-select --install, then try again. ${nothing}`,
    );
  for (const [program, name] of [
    ["git", "Git"],
    ["python3", "Python 3"],
  ])
    if (!(await works(env, program, "--version")))
      throw new Failed(
        1,
        `${name} is missing. Install it, then try again. ${nothing}`,
      );
}

const plain = (text: string) => text.replace(/\p{Cc}/gu, "?");

const pairingIn = (home: string) => {
  try {
    return readPairing(filesIn(home));
  } catch {
    throw new Failed(
      1,
      "The pairing of this computer cannot be read. Run ducky leave, then join again.",
    );
  }
};

// Whether Ducky knows this computer, after its answer was lost.
async function isKnown(saved: Saved, { patience, times }: Parts) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const limit = setTimeout(resolve, patience, false);
  const here = stay(saved, {
    ...{ times, connected() {} },
    changed: ({ state }) => state === "ready" && resolve(true),
  });
  const found = await promise;
  clearTimeout(limit);
  here.close();
  return found;
}

async function pairWith(
  link: string,
  parts: Parts,
  { ask, say }: NonNullable<Parts["terminal"]>,
) {
  const files = filesIn(parts.home);
  let isOfUser = false;
  let saved: Saved | undefined;
  try {
    await pair(link, {
      name: hostname()
        .replace(/\.local$/, "")
        .slice(0, 40),
      times: parts.times,
      async agree({ ducky, kind }) {
        isOfUser = kind === "use";
        if (isOfUser) return false;
        say(
          `Ducky on ${plain(ducky)} will be able to run programs with your account on this computer, and to read your files.`,
        );
        const answer = await ask("Write yes to go on: ");
        return answer.trim().toLowerCase() === "yes";
      },
      save(value) {
        saved = value;
        savePairing(files, value);
      },
    });
  } catch (error) {
    const isLost = error instanceof NotJoined && error.reason === "unknown";
    if (isLost && saved && (await isKnown(saved, parts))) return;
    rmSync(files.pairing, { force: true });
    if (isOfUser)
      throw new Failed(
        1,
        "This link is for a computer that uses Ducky. Create one with ducky pair run.",
      );
    if (isLost)
      throw new Failed(
        1,
        "The answer of Ducky was lost. Remove this computer under Relay in Settings if it is there, then create a new link with ducky pair run.",
      );
    if (error instanceof WrongLink) throw new Failed(2, error.message);
    if (error instanceof NotJoined) throw new Failed(1, error.message);
    throw error;
  }
}

const root = fileURLToPath(new URL("..", import.meta.url));
const folders = "command relay server services shared deploy".split(" ");
const single = ["package.json", "package-lock.json", "tsconfig.json"];
// A file for the tests, or one that can have a secret.
const isLeftOut = (file: string) =>
  /\.(test|fixture)\.ts$|^\.env|^node_modules$/.test(basename(file));

// The service runs a copy, so a change of this folder or its removal does not stop it.
async function install({ env, home, manager }: Parts) {
  const { app, service: log } = filesIn(home);
  const next = app + ".new";
  rmSync(next, { recursive: true, force: true });
  for (const name of [...folders, ...single])
    cpSync(path(root, name), path(next, name), {
      ...{ recursive: true, filter: (from) => !isLeftOut(from) },
    });
  await execute(
    "npm",
    ["ci", "--omit=dev", "--no-audit", "--no-fund"],
    // Its output can be long.
    { cwd: next, env, maxBuffer: 50_000_000 },
  );
  await manager!.stop(label);
  rmSync(app, { recursive: true, force: true });
  renameSync(next, app);
  await manager!.write({
    ...{ label, cwd: app, log, keep: true },
    args: [process.execPath, "--import", "tsx", "command/joined.ts"],
    env: { PATH: pathFor(env.PATH) },
  });
  await manager!.start(label);
}

export async function join(args: string[], parts: Parts) {
  const terminal = terminalOf(parts);
  const { manager } = parts;
  if (args.length > 1)
    throw new Failed(2, "Give only the link: ducky join <link>.");
  const problems = manager
    ? await manager.problems()
    : ["Ducky can run agents only on a Mac or on Linux."];
  if (problems.length) throw new Failed(1, [...problems, nothing].join("\n"));
  await checkPrograms(parts);
  const known = pairingIn(parts.home);
  // Other accounts can read the arguments of a program, and not this answer.
  const link =
    args[0] ??
    (known
      ? undefined
      : (await terminal.ask("Paste the link of ducky pair run: ")).trim());
  if (!link && !known)
    throw new Failed(2, "Give the link that ducky pair run printed.");
  if (link && known)
    throw new Failed(
      1,
      `This computer already runs agents for ${plain(known.ducky)}. Run ducky leave first.`,
    );
  if (link) await pairWith(link, parts, terminal);
  terminal.say("Installing the service…");
  try {
    await install(parts);
  } catch (error) {
    const { stderr } = error as { stderr?: string };
    terminal.say(plainLines(stderr || (error as Error).message));
    throw new Failed(
      1,
      "It is paired, but its service did not start. Run ducky join again.",
    );
  }
  return "This computer joined. Turn it on in Ducky, in Settings, under Computers.";
}

const plainLines = (text: string) =>
  text.trim().split("\n").slice(-20).map(plain).join("\n");

const listed = new Intl.ListFormat("en", { type: "conjunction" });

export async function leave(args: string[], parts: Parts) {
  terminalOf(parts);
  if (args.length) throw new Failed(2, "ducky leave needs nothing else.");
  const { home, manager } = parts;
  const files = filesIn(home);
  // First, so that nothing connects again even if the rest fails.
  rmSync(files.pairing, { force: true });
  let isLeft = false;
  try {
    await manager?.stop(label, { atMost: 15_000 });
    await manager?.forget(label);
    isLeft = !!(await manager?.state(label));
  } catch {
    isLeft = true;
  }
  for (const app of [files.app, files.app + ".new"])
    rmSync(app, { recursive: true, force: true });
  if (isLeft)
    throw new Failed(
      1,
      "The pairing is gone, but the service of Ducky perhaps still runs here. Run ducky leave again.",
    );
  const tools = listed.format(agentServices().map((s) => s.name));
  return `Ducky cannot start anything here any more. Agents that already work in ${tools} go on. Stop them there.`;
}
