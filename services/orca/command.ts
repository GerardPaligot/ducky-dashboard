import { join } from "node:path";
import { z } from "zod";
import { ComputerAway, isAway } from "../../server/computers/away.ts";
import { type Link, type There } from "../../server/computers/link.ts";
import { removeTimeout } from "../../server/git.ts";
import { createTimeout, options } from "../../server/orchestrators/index.ts";
import { ranTooLong } from "../../server/sources/problems.ts";
import { places, screenReader } from "./places.mjs";
import { refusalOf } from "./refusals.ts";

const inHome = (home: string, path: string) =>
  path.startsWith("/") ? path : join(home, path);

function placesOn(platform: string) {
  const own = new Map(Object.entries(places)).get(platform);
  if (!own) throw Error("Ducky does not know where Orca is on this system.");
  return own;
}

// Where Orca keeps its data on another computer.
export const folderIn = ({
  home,
  platform,
}: Pick<There, "home" | "platform">) => inHome(home, placesOn(platform).folder);

// What each command of Orca gets, also on another computer.
export function callOf(args: string[], environment = "local") {
  const [group, action] = args;
  const creates =
    (group === "worktree" && action === "create") ||
    (group === "agent" && action === "launch");
  const removes = group === "worktree" && action === "rm";
  return {
    args: [
      ...args,
      // Orca refuses this option here, because accounts and pairings are always local.
      ...(["account", "environment"].includes(group)
        ? []
        : ["--environment", environment]),
      "--json",
    ],
    timeout: removes
      ? removeTimeout
      : creates
        ? createTimeout
        : options.timeout,
    // Every workspace row carries each agent's last message.
    most: 32 * 1024 * 1024,
  };
}

export const answerOf = (stdout: string) =>
  z
    .object({ ok: z.literal(true), result: z.unknown() })
    .parse(JSON.parse(stdout)).result;

const reached = z.object({ runtime: z.object({ reachable: z.literal(true) }) });

// The command of Orca on another computer, for the Orca that runs there.
export function createOrcaCommand({ computer, disk, run, there }: Link) {
  let known: Promise<string> | undefined;

  async function ask(path: string, args: string[]) {
    const { args: all, ...limits } = callOf(args);
    const { stdout } = await run({
      argv: [path, ...all],
      set: { ORCA_USER_DATA_PATH: folderIn(found()) },
      ...limits,
    });
    return answerOf(stdout);
  }

  function found() {
    const now = there();
    if (!now) throw new ComputerAway(computer);
    return now;
  }

  async function find(): Promise<string> {
    const { home, platform } = found();
    const paths = placesOn(platform).paths.map((path) => inHome(home, path));
    const infos = await disk.infos(paths, { follow: true });
    let late: unknown;
    for (const path of paths.filter((_, i) => !("code" in infos[i]))) {
      if ((await disk.real(path)) === screenReader) continue;
      try {
        reached.parse(await ask(path, ["status"]));
        return path;
      } catch (error) {
        if (isAway(error)) throw error;
        // Another program, or an Orca that does not work. The next one can be the right one.
        if (ranTooLong(error)) late = error;
      }
    }
    throw late ?? Error("No Orca answers there.");
  }

  return async (args: string[]): Promise<unknown> => {
    const search = (known ??= find());
    try {
      return await ask(await search, args);
    } catch (error) {
      // Orca said why it refused, so the command is the right one.
      if (!refusalOf(error) && known === search) known = undefined;
      throw error;
    }
  };
}
