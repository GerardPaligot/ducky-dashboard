import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { ComputerAway, isAway } from "../../server/computers/away.ts";
import { diskHere, failure } from "../../server/computers/disk.ts";
import { type Link, type Row } from "../../server/computers/link.ts";
import { Refusal } from "../../server/refusal.ts";
import { pairingOf } from "../../shared/schema/computers.ts";
import { type Adapter, type Elsewhere } from "../../server/sources/roles.ts";
import {
  execute,
  options,
  type Orchestrator,
} from "../../server/orchestrators/index.ts";
import { together } from "../../server/orchestrators/together.ts";
import { createOrcaAt, createTurns, type Place, type Turns } from "./at.ts";
import { answerOf, callOf, createOrcaCommand, folderIn } from "./command.ts";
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

// `environment` is this Mac, or the ID of a pairing. Only Open asks through one.
export async function orca(
  args: string[],
  environment?: string,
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
  const { args: all, most, timeout } = callOf(args, environment);
  const { stdout } = await execute(commandHere(), all, {
    ...options,
    ...{ env, timeout, maxBuffer: most },
  });
  return answerOf(stdout);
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

// The starts on each computer. They stay when its adapter is made again, such as for a new name,
// because a start can still run.
const turnsOn = new WeakMap<Link, Turns>();

const environments = z.object({
  environments: z.array(z.object({ id: z.string().min(1), name: z.string() })),
});
export const orcaElsewhere = (ask: typeof orca = orca): Elsewhere => ({
  pairings: async () =>
    environments
      .parse(await ask(["environment", "list"]))
      .environments.map(({ id, name }) => ({ id, name })),
  check: {
    what: "Orca",
    help: (name) => `The Orca of ${name} does not answer. Open it there.`,
    run: (_, link) => createOrcaCommand(link)(["status"]),
  },
});

// The Orca of another computer, asked there. Only its windows need a pairing of the Orca of this
// Mac.
export function orcaOn(
  link: Link,
  pairing: string | undefined,
  // What the owner calls the computer.
  name: string,
  // The Orca of this Mac, which shows its agents. A test always names an invented one.
  desktop: Omit<Desktop, "ask">,
  ask: typeof orca = orca,
): Orchestrator {
  const { computer, disk, query, there } = link;
  const run = createOrcaCommand(link);
  const turns = turnsOn.get(link) ?? createTurns();
  turnsOn.set(link, turns);
  const cannotShow = (what: string) =>
    new Refusal(
      409,
      `Orca cannot show this ${what} from here. Open it in Orca on ${name}.`,
    );
  const known = () => {
    const found = there();
    if (!found) throw new ComputerAway(computer);
    return found;
  };
  const homeThere = () => known().home;
  const dataThere = () => folderIn(known());
  const place: Place = {
    run,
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
      async open({ id, title, workspace }) {
        if (!pairing) throw cannotShow("agent");
        await showThere(
          { ...desktop, ask },
          { computer: name, pairing },
          { id, title, workspace: workspace!.name },
        );
      },
      async openFile() {
        throw cannotShow("file");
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
    together(createOrca(), computers, (saved, link) =>
      orcaOn(link, pairingOf(saved), saved.name, { folder: folderHere() }),
    ),
  elsewhere: orcaElsewhere(),
} satisfies Adapter;
