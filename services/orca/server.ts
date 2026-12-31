import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { ComputerAway, isAway } from "../../server/computers/away.ts";
import { diskHere, failure } from "../../server/computers/disk.ts";
import { type Link, type Row } from "../../server/computers/link.ts";
import { removeTimeout } from "../../server/git.ts";
import { Refusal } from "../../server/refusal.ts";
import { type Adapter, type Elsewhere } from "../../server/sources/roles.ts";
import {
  createTimeout,
  execute,
  options,
  type Orchestrator,
} from "../../server/orchestrators/index.ts";
import { together } from "../../server/orchestrators/together.ts";
import { createOrcaAt, createTurns, type Place, type Turns } from "./at.ts";
import { createOrcaCommand, statusAnswer } from "./command.ts";
import { findOrca } from "./find.mjs";
import { places } from "./places.mjs";
import { settingsThere } from "./settings.ts";
import { type Desktop, showThere } from "./show-there.ts";

// On Linux, `orca` alone can start the screen reader, so only a command that was found counts.
function commandHere() {
  if (process.platform !== "linux")
    return process.env.ORCA_CLI_COMMAND || "orca";
  const found = findOrca();
  // As Node says it for a program that is not there.
  if (!found) throw Object.assign(Error("No Orca here"), { code: "ENOENT" });
  return found;
}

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
    commandHere(),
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

// Where the Orca of this computer keeps its data.
const folderHere = () =>
  process.env.ORCA_USER_DATA_PATH ||
  join(
    homedir(),
    places[process.platform === "linux" ? "linux" : "darwin"].folder,
  );

export function createOrca(
  run: typeof orca = orca,
  folder = folderHere(),
): Orchestrator {
  return createOrcaAt({
    run: (args) => run(args),
    disk: diskHere,
    data: () => folder,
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
    settings: (provider, account) =>
      settingsThere(
        ...([{ disk: diskHere, query: queryHere }, homedir()] as const),
        ...([folder, provider, account] as const),
      ),
  });
}

// One question to a database of this computer, which it only reads. It fails as on another one.
const queryHere: Link["query"] = async (path, sql, values = []) => {
  if (!existsSync(path)) throw failure("ENOENT");
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db.prepare(sql).all(...values) as Row[];
    } finally {
      db.close();
    }
  } catch {
    throw failure("ESQLITE");
  }
};

const database = "agent-session-domain.db";

// Ducky reads the Orca of another computer only on Linux.
const folderThere = places.linux.folder;

// The starts on each computer. They stay when its adapter is made again, such as for a new name,
// because a start can still run.
const turnsOn = new WeakMap<Link, Turns>();

const environments = z.object({
  environments: z.array(z.object({ id: z.string().min(1), name: z.string() })),
});
const reached = z.object({
  runtime: z.object({
    reachable: z.literal(true),
    runtimeId: z.string().min(1),
  }),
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
    async run({ name, orca = "" }, link) {
      const { runtime } = reached.parse(await ask(["status"], orca));
      // A start needs it, to read the accounts there.
      const command = createOrcaCommand(link, async () => runtime.runtimeId);
      await command(["status"]).catch((error) => {
        if (isAway(error)) throw error;
        throw new Refusal(
          409,
          `Ducky did not find the command of this Orca on ${name}, so it cannot read the accounts there. Install Orca in its usual folder.`,
        );
      });
    },
  },
  async originOf({ orca = "" }, folder) {
    const found = repos.parse(await ask(["repo", "list"], orca));
    return found.repos.find((r) => r.path === folder)?.gitRemoteIdentity
      ?.remoteUrl;
  },
});

// The Orca of another computer, asked through a pairing of the Orca of this Mac.
export function orcaOn(
  link: Link,
  environment: string,
  // What the owner calls the computer.
  name: string,
  // The Orca of this Mac, which shows its agents. A test always names an invented one.
  desktop: Omit<Desktop, "ask">,
  ask: typeof orca = orca,
): Orchestrator {
  const { computer, disk, query, there } = link;
  const command = createOrcaCommand(
    link,
    async () =>
      statusAnswer.parse(await ask(["status"], environment)).runtime.runtimeId,
  );
  const turns = turnsOn.get(link) ?? createTurns();
  turnsOn.set(link, turns);
  const homeThere = () => {
    const known = there();
    if (!known) throw new ComputerAway(computer);
    return known.home;
  };
  const dataThere = () => join(homeThere(), folderThere);
  const place: Place = {
    run: (args) =>
      args[0] === "account" ? command(args) : ask(args, environment),
    disk,
    data: dataThere,
    async records(sql, values) {
      const path = join(dataThere(), database);
      try {
        return await query(path, sql, values);
      } catch (error) {
        if (isAway(error)) throw error;
        // Nobody can tell what these agents did, which is not the same as nothing.
        const ids = z.array(z.string()).parse(JSON.parse(values[0]));
        return ids.map((agentId) => ({ agentId }));
      }
    },
    async settings(provider, account) {
      const home = homeThere();
      return settingsThere(
        ...([{ disk, query }, home, dataThere()] as const),
        ...([provider, account] as const),
      );
    },
    there: {
      open: ({ id, title, workspace }) =>
        showThere(
          { ...desktop, ask },
          { computer: name, pairing: environment },
          { id, title, workspace: workspace!.name },
        ),
      async openFile() {
        throw new Refusal(
          409,
          `Orca cannot show this file from here. Open it in Orca on ${name}.`,
        );
      },
    },
  };
  return createOrcaAt(place, turns);
}

const shownWindow = z.object({
  app: z.object({ desktopWindowStatus: z.string() }),
});

// Whether the Orca of this computer can show something. Only its own word counts, because a
// button that is missing cannot say why.
export async function hasWindow(ask: typeof orca = orca) {
  const found = shownWindow.safeParse(
    await ask(["status"]).catch(() => undefined),
  );
  return found.data?.app.desktopWindowStatus !== "blocked";
}

export default {
  hasWindow,
  agents: (computers) =>
    together(createOrca(), computers, ({ name, orca = "" }, link) =>
      orcaOn(link, orca, name, { folder: folderHere() }),
    ),
  elsewhere: orcaElsewhere(),
} satisfies Adapter;
