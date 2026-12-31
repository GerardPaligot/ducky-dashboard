import { homedir } from "node:os";
import { join } from "node:path";
import { diskHere } from "../../server/computers/disk.ts";
import { type Link } from "../../server/computers/link.ts";
import { ComputerAway } from "../../server/computers/away.ts";
import { removeTimeout } from "../../server/git.ts";
import {
  createTimeout,
  execute,
  options,
  type Orchestrator,
} from "../../server/orchestrators/index.ts";
import { together } from "../../server/orchestrators/together.ts";
import { type Adapter } from "../../server/sources/roles.ts";
import { createPaseoAt, dataFolder, statusCommand } from "./at.ts";
import { askFile } from "./timeline.ts";

const timeoutOf = (args: string[]) => {
  const creates =
    args[0] === "run" || (args[0] === "workspace" && args[1] === "create");
  const removes = args[0] === "worktree" && args[1] === "archive";
  return removes ? removeTimeout : creates ? createTimeout : options.timeout;
};

function answerIn(stdout: string): unknown {
  const response: unknown = stdout.trim() ? JSON.parse(stdout) : {};
  if (
    response &&
    typeof response === "object" &&
    "error" in response &&
    response.error
  )
    throw Error();
  return response;
}

// Paseo treats an inherited caller as the parent even with an explicit workspace.
const caller = ["PASEO_AGENT_ID", "PASEO_AGENT_CWD", "PASEO_WORKSPACE_ID"];

export async function paseo(args: string[]): Promise<unknown> {
  const env = { ...process.env };
  for (const name of caller) delete env[name];
  const { stdout } = await execute("paseo", args, {
    ...options,
    ...{ env, timeout: timeoutOf(args) },
  });
  return answerIn(stdout);
}

export function createPaseo(
  run: typeof paseo = paseo,
  // Where Paseo keeps its data.
  home = process.env.PASEO_HOME || join(homedir(), ".paseo"),
): Orchestrator {
  return createPaseoAt({
    ...{ run, disk: diskHere, data: async () => home },
    ask: askFile(() =>
      join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "paseo.db"),
    ),
    accountHome: homedir,
    host: () => process.env.PASEO_HOST,
  });
}

// The Paseo of another computer, asked there. It never becomes a host of this one.
export function paseoOn({ computer, disk, query, run: start, there }: Link) {
  const run = async (args: string[]) => {
    const { stdout } = await start({
      argv: ["paseo", ...args],
      unset: ["PASEO_HOST", ...caller],
      ...{ timeout: timeoutOf(args), most: options.maxBuffer },
    });
    return answerIn(stdout);
  };
  const home = () => {
    const known = there();
    if (!known) throw new ComputerAway(computer);
    return known.home;
  };
  const data = async () => dataFolder(await run(statusCommand), home());
  return createPaseoAt({
    ...{ run, disk, data, home, accountHome: home },
    ask: async (sql, values) =>
      query(join(await data(), "paseo.db"), sql, values),
  });
}

export default {
  agents: (computers) =>
    together(createPaseo(), computers, (_, link) => paseoOn(link)),
  elsewhere: {
    check: {
      what: "Paseo",
      help: (name) =>
        `The Paseo of ${name} does not answer. Start its daemon there.`,
      async run(_, { run, there }) {
        const { stdout } = await run({
          argv: ["paseo", ...statusCommand],
          unset: ["PASEO_HOST", ...caller],
          ...{ timeout: 10_000, most: options.maxBuffer },
        });
        dataFolder(answerIn(stdout), there()?.home ?? "/");
      },
    },
  },
} satisfies Adapter;
