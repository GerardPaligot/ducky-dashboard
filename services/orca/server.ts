import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type Provider } from "../../shared/schema/tools.ts";
import { ComputerAway, isAway } from "../../server/computers/away.ts";
import { diskHere } from "../../server/computers/disk.ts";
import { type Link, type Row } from "../../server/computers/link.ts";
import { type Run } from "../../server/computers/run.ts";
import { removeTimeout } from "../../server/git.ts";
import { Refusal } from "../../server/refusal.ts";
import { askAccount } from "../../server/computers/sign-in.ts";
import { type Adapter, type Elsewhere } from "../../server/sources/roles.ts";
import {
  createTimeout,
  execute,
  options,
  type Orchestrator,
} from "../../server/orchestrators/index.ts";
import { together } from "../../server/orchestrators/together.ts";
import { createOrcaAt } from "./at.ts";
import { settingsThere } from "./settings.ts";

// `environment` is this Mac, or the ID of a pairing with the Orca of another computer.
export async function orca(
  args: string[],
  environment = "local",
): Promise<unknown> {
  // Orca's variables identify the calling chat. Ducky must never act as it.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("ORCA_") ||
        key === "ORCA_CLI_COMMAND" ||
        key === "ORCA_USER_DATA_PATH",
    ),
  );
  const creates =
    (args[0] === "worktree" && args[1] === "create") ||
    (args[0] === "agent" && args[1] === "launch");
  const removes = args[0] === "worktree" && args[1] === "rm";
  const { stdout } = await execute(
    process.env.ORCA_CLI_COMMAND || "orca",
    [
      ...args,
      // Orca refuses this option here, because accounts and pairings are always local.
      ...(["account", "environment"].includes(args[0])
        ? []
        : ["--environment", environment]),
      "--json",
    ],
    {
      ...options,
      env,
      timeout: removes
        ? removeTimeout
        : creates
          ? createTimeout
          : options.timeout,
      // Every workspace row carries each agent's last message.
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return z
    .object({ ok: z.literal(true), result: z.unknown() })
    .parse(JSON.parse(stdout)).result;
}

export function createOrca(
  run: typeof orca = orca,
  // Where Orca keeps its data.
  folder = process.env.ORCA_USER_DATA_PATH ||
    join(homedir(), "Library/Application Support/orca"),
): Orchestrator {
  return createOrcaAt({
    run: (args) => run(args),
    disk: diskHere,
    async records(sql, values) {
      const path = join(folder, database);
      if (!existsSync(path)) return;
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        return db.prepare(sql).all(...values) as Row[];
      } finally {
        db.close();
      }
    },
  });
}

const database = "agent-session-domain.db";

// The usual folder of Orca on Linux.
const folderThere = ".config/orca";

const unnamed = "Signed-in account";

async function accountOn(run: Run, provider: Provider, settings?: string) {
  const found = await askAccount(run, provider, settings).catch((error) => {
    if (isAway(error)) throw error;
  });
  return found || unnamed;
}

const environments = z.object({
  environments: z.array(z.object({ id: z.string().min(1), name: z.string() })),
});
const reached = z.object({
  runtime: z.object({ reachable: z.literal(true) }),
});
const repos = z.object({
  repos: z.array(
    z.object({
      path: z.string(),
      gitRemoteIdentity: z.object({ remoteUrl: z.string() }).nullish(),
    }),
  ),
});

export const orcaElsewhere = (ask: typeof orca = orca): Elsewhere => ({
  pairings: async () =>
    environments
      .parse(await ask(["environment", "list"]))
      .environments.map(({ id, name }) => ({ id, name })),
  check: {
    what: "Orca",
    help: (name) =>
      `The Orca of ${name} does not answer. Open it there, and check its pairing in Orca on this Mac.`,
    run: async ({ orca = "" }) => reached.parse(await ask(["status"], orca)),
  },
  async originOf({ orca = "" }, folder) {
    const found = repos.parse(await ask(["repo", "list"], orca));
    return found.repos.find((r) => r.path === folder)?.gitRemoteIdentity
      ?.remoteUrl;
  },
});

// The Orca of another computer, asked through a pairing of the Orca of this Mac.
export function orcaOn(
  { computer, disk, query, run, there }: Link,
  environment: string,
  // What the owner calls the computer.
  name: string,
  ask: typeof orca = orca,
): Orchestrator {
  const cannotShow = (what: string) =>
    new Refusal(
      409,
      `Orca cannot show this ${what} from here. Open it in Orca on ${name}.`,
    );
  const homeThere = () => {
    const known = there();
    if (!known) throw new ComputerAway(computer);
    return known.home;
  };
  const settings = (provider: Provider) => {
    const home = homeThere();
    const data = join(home, folderThere);
    return settingsThere({ disk, query }, home, data, provider);
  };
  return createOrcaAt({
    run: (args) => ask(args, environment),
    disk,
    async records(sql, values) {
      const path = join(homeThere(), folderThere, database);
      try {
        return await query(path, sql, values);
      } catch (error) {
        if (isAway(error)) throw error;
        // Nobody can tell what these agents did, which is not the same as nothing.
        const ids = z.array(z.string()).parse(JSON.parse(values[0]));
        return ids.map((agentId) => ({ agentId }));
      }
    },
    there: {
      // Its name and its skills come from the same folder.
      async account(provider) {
        const place = await settings(provider).catch((error) => {
          if (isAway(error)) throw error;
        });
        return place ? accountOn(run, provider, place.settings) : unnamed;
      },
      settings: async (provider) => settings(provider),
      async open(path) {
        await ask([
          ...["open", "--new-window", "path:" + path],
          ...["--host", "runtime:" + environment],
        ]).catch(() => {
          throw cannotShow("agent");
        });
      },
      async openFile() {
        throw cannotShow("file");
      },
    },
  });
}

export default {
  agents: (computers) =>
    together(createOrca(), computers, ({ name, orca = "" }, link) =>
      orcaOn(link, orca, name),
    ),
  elsewhere: orcaElsewhere(),
} satisfies Adapter;
