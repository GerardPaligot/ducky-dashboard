import { join } from "node:path";
import { z } from "zod";
import { ComputerAway, isAway } from "../../server/computers/away.ts";
import { type Link } from "../../server/computers/link.ts";
import { refusalOf } from "./refusals.ts";

// The command of Orca on another computer, through SSH. A pairing refuses the commands about
// accounts, which work only on their own computer.

// Where Orca keeps its data, and where its command can be, by platform. `orca` alone is also
// the screen reader of GNOME, so nothing starts it by its name.
const usual = new Map<string, { folder: string; paths: string[] }>([
  [
    "linux",
    {
      folder: ".config/orca",
      paths: [
        ".local/bin/orca-ide",
        ".local/bin/orca",
        "/opt/Orca/resources/bin/orca-ide",
        "/opt/orca-ide/resources/bin/orca-ide",
      ],
    },
  ],
  [
    "darwin",
    {
      folder: "Library/Application Support/orca",
      paths: ["/Applications/Orca.app/Contents/Resources/bin/orca"],
    },
  ],
]);

const screenReader = "/usr/bin/orca";

const answer = z.object({
  ok: z.literal(true),
  result: z.unknown(),
  _meta: z.object({ runtimeId: z.string().min(1) }),
});

export const statusAnswer = z.object({
  runtime: z.object({ runtimeId: z.string().min(1) }),
});

type Found = { path: string; runtimeId: string };

export function createOrcaCommand(
  { computer, disk, run, there }: Link,
  // The Orca that the pairing reaches, which has to be the same one.
  pairedId: () => Promise<string>,
) {
  let known: Promise<Found> | undefined;

  async function ask(path: string, args: string[]) {
    const { folder } = placesOf();
    const { stdout } = await run({
      argv: [path, ...args, "--json"],
      set: { ORCA_USER_DATA_PATH: folder },
      timeout: 15_000,
      most: 32 * 1024 * 1024,
    });
    return answer.parse(JSON.parse(stdout));
  }

  function placesOf() {
    const found = there();
    if (!found) throw new ComputerAway(computer);
    const { home, platform } = found;
    const own = usual.get(platform);
    if (!own) throw Error("Ducky does not know where Orca is on this system.");
    const inHome = (path: string) =>
      path.startsWith("/") ? path : join(home, path);
    return { folder: inHome(own.folder), paths: own.paths.map(inHome) };
  }

  async function find(): Promise<Found> {
    const { paths } = placesOf();
    const runtimeId = await pairedId();
    const infos = await disk.infos(paths, { follow: true });
    for (const path of paths.filter((_, i) => !("code" in infos[i]))) {
      if ((await disk.real(path)) === screenReader) continue;
      try {
        const { result } = await ask(path, ["status"]);
        if (statusAnswer.parse(result).runtime.runtimeId === runtimeId)
          return { path, runtimeId };
      } catch (error) {
        if (isAway(error)) throw error;
        // Another program, or an Orca that does not work. The next one can be the right one.
      }
    }
    throw Error("No command there reaches the paired Orca.");
  }

  return async (args: string[]): Promise<unknown> => {
    const search = (known ??= find());
    const forget = () => {
      if (known === search) known = undefined;
    };
    try {
      const { path, runtimeId } = await search;
      const { _meta, result } = await ask(path, args);
      if (_meta.runtimeId !== runtimeId)
        throw Error("Another Orca answered there.");
      return result;
    } catch (error) {
      // Orca said why it refused, so the command is the right one.
      if (!refusalOf(error)) forget();
      throw error;
    }
  };
}
