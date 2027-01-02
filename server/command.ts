// The command `ducky` for the agents and for the owner: one file with all its code, and a
// launcher that knows the address of this Ducky. It is written here and, for the agents, on
// each other computer.
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, stop } from "esbuild";
import { z } from "zod";
import { type ComputerId } from "../shared/places.ts";
import { commandFolder, link, type LinkState } from "./command-link.ts";
import { ComputerAway, isAway } from "./computers/away.ts";
import { diskHere, exists } from "./computers/disk.ts";
import { type Computers } from "./computers/index.ts";
import { type Link } from "./computers/link.ts";
import { runHere } from "./computers/run.ts";
import { openPrivate, quoted } from "../command/private-folder.ts";
import { NotStarted } from "./refusal.ts";

const program = "ducky.mjs";
const limit = 10_000;
const leastNode = 22;
const lasts = 60_000;
// An open page asks every 15 seconds, so the last check is never older than a minute.
const isFresh = 30_000;
// What the check without a start gives as its key. No key of an agent is like it, and Ducky
// answers it with a refusal.
const noKey = "no-key.header";

// Without a wait for the other work of the server.
async function pack() {
  const { outputFiles } = await build({
    entryPoints: [
      fileURLToPath(new URL("../command/index.ts", import.meta.url)),
    ],
    ...{ bundle: true, minify: true, write: false, logLevel: "silent" },
    // They work only in the folder of Ducky.
    external: ["*/join.ts", "*/dashboard/index.ts"],
    ...{ platform: "node", format: "esm", target: "node" + leastNode },
  });
  // Its process would stay as long as the server.
  await stop();
  return outputFiles[0].text;
}

const inShell = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

// Its second line changes with everything that it depends on.
function launcherOf(
  code: string,
  {
    address,
    folder,
    node,
    socket = "",
  }: Record<"address" | "folder" | "node", string> & { socket?: string },
) {
  const hash = createHash("sha256");
  for (const part of [code, address, socket, node]) hash.update(part + "\0");
  return `#!/bin/sh
# Ducky ${hash.digest("hex")}
unset NODE_OPTIONS
if [ ! -x ${inShell(node)} ]; then
  echo 'The command of Ducky cannot run, because Node.js is not where it was. Restart Ducky.' >&2
  exit 1
fi
DUCKY_ADDRESS=${inShell(address)} DUCKY_SOCKET=${inShell(socket)} exec ${inShell(node)} ${inShell(join(folder, program))} "$@"
`;
}

export type DuckyCommand = ReturnType<typeof openCommand>;

export function openCommand({
  address,
  computers,
  dbPath,
  home,
  note,
  now = Date.now,
  socket,
}: {
  address: string;
  computers?: Pick<Computers, "link" | "saved">;
  dbPath: string;
  home: string;
  note: (text: string) => void;
  now?: () => number;
  // The one of this computer.
  socket: string;
}) {
  let packed: Promise<string> | undefined;
  const code = () => (packed ??= pack());

  // The files that the agents of one computer use, written again only when they change.
  async function write(
    { disk, run }: Pick<Link, "disk" | "run">,
    folder: string,
    findNode: () => Promise<string>,
    socket?: string,
  ) {
    const launcher = quoted(join(folder, "ducky"));
    const file = join(folder, program);
    // Together, because each one is a trip to the other computer.
    const [node, known, isThere] = await Promise.all([
      findNode(),
      disk
        .read(launcher)
        .then(({ bytes }) => bytes.toString("utf8"))
        .catch((error: unknown) => {
          if (isAway(error)) throw error;
        }),
      exists(disk, file),
    ]);
    const text = launcherOf(await code(), {
      ...{ address, folder },
      ...{ node: quoted(node), socket: socket && quoted(socket) },
    });
    if (known !== text || !isThere)
      // The launcher last, because it names the program.
      for (const [path, content, mode] of [
        [join(folder, noKey), "Authorization: Bearer none\n", 0o600],
        [file, await code(), 0o600],
        [launcher, text, 0o700],
      ] as const) {
        const draft = path + ".new";
        await disk.remove(draft);
        await disk.write(draft, content, mode);
        await run({ argv: ["mv", "-f", draft, path], timeout: limit });
      }
    return launcher;
  }

  async function writeHere() {
    const folder = commandFolder(dbPath);
    openPrivate(folder);
    return write(
      { disk: diskHere, run: runHere },
      folder,
      async () => process.execPath,
      socket,
    );
  }

  async function writeThere(link: Link, keys: string, socket: string) {
    const findNode = async () => {
      const { stdout } = await link.run({
        argv: [
          ...(["node", "-p"] as const),
          "JSON.stringify([process.execPath, process.versions.node])",
        ],
        timeout: limit,
      });
      const [node, version] = z
        .tuple([z.string().startsWith("/"), z.string()])
        .parse(JSON.parse(stdout));
      if (parseInt(version) < leastNode) throw Error();
      return node;
    };
    return write(link, dirname(keys), findNode, socket);
  }

  // One writes the files for each connection, and the starts at the same time share it. What
  // keeps the command from running counts for a minute.
  const tries = new Map<
    ComputerId | undefined,
    {
      since: string;
      path: Promise<string>;
      failedAt?: number;
      // When the command last reached Ducky from there.
      reachedAt?: number;
      // A check that no start asked for. It never rejects.
      checking?: Promise<void>;
    }
  >();
  // When the last check that no start asked for began, for each connection.
  const checks = new Map<
    ComputerId | undefined,
    { since: string; at: number }
  >();

  const isRecent = (at?: number) => at !== undefined && now() - at < lasts;

  function written(computer?: ComputerId) {
    const link = computer === undefined ? undefined : computers?.link(computer);
    const there = link?.there();
    if (computer !== undefined && !(link && there))
      return Promise.reject(new ComputerAway(computer));
    const since = link?.state().since ?? "";
    const known = tries.get(computer);
    const isOver = known?.failedAt !== undefined && !isRecent(known.failedAt);
    if (known?.since === since && !isOver) return known.path;
    const path =
      link && there ? writeThere(link, there.keys, there.socket) : writeHere();
    tries.set(computer, { since, path });
    return path;
  }

  // Why no agent can work there. The note has no name, because others can read the log.
  function problem(computer: ComputerId | undefined, isBroken: boolean) {
    const saved = computers?.saved() ?? [];
    const at = saved.findIndex((c) => c.id === computer);
    const what = isBroken ? "cannot run" : "cannot reach Ducky";
    note(
      `The command of Ducky ${what} on ${at < 0 ? "this computer" : "computer " + (at + 1)}, so no agent starts there.`,
    );
    const where = at < 0 ? "this computer" : saved[at].name;
    const todo =
      at < 0
        ? "Run `npm run setup`"
        : isBroken
          ? "Install Node.js 22 or later there"
          : `Turn ${where} off and on again in the settings of Ducky`;
    return new NotStarted(
      `The command of Ducky ${what} on ${where}, and an agent needs it to answer. Nothing was started or sent. ${todo}, then try again in one minute.`,
      true,
    );
  }

  // Any answer says that Ducky is there, also a refusal. This address does not exist.
  const reaches = (run: Link["run"], launcher: string, keyFile: string) =>
    run({
      argv: [launcher, "ask", "/api/none", "--key", keyFile],
      timeout: limit,
    }).catch((error: unknown) => {
      if (isAway(error) || !(error as { stdout?: string }).stdout) throw error;
    });

  // The path of the launcher where this agent works, which ran there. With the file of a key, it
  // reached Ducky within the last minute, because a program takes longer than a click should.
  // Rejects with what the owner can do.
  async function at(computer?: ComputerId, keyFile?: string) {
    let runs = async () => false;
    const path = written(computer);
    const mine = tries.get(computer);
    try {
      const launcher = await path;
      const { run } = computer ? computers!.link(computer)! : { run: runHere };
      const version = () =>
        run({ argv: [launcher, "version"], timeout: limit });
      if (keyFile && !isRecent(mine?.reachedAt)) await mine?.checking;
      if (!keyFile) await version();
      else if (!isRecent(mine?.reachedAt)) {
        runs = () =>
          version().then(
            () => true,
            () => false,
          );
        await reaches(run, launcher, keyFile);
        if (mine) mine.reachedAt = now();
      }
      return launcher;
    } catch (error) {
      // It says nothing about the command.
      if (isAway(error)) {
        if (mine && tries.get(computer) === mine) tries.delete(computer);
        throw error;
      }
      if (error instanceof NotStarted) throw error;
      const why = problem(computer, !(await runs()));
      // The next starts do not wait for the same failure.
      if (mine && mine.failedAt === undefined) {
        mine.failedAt = now();
        mine.path = Promise.reject(why);
        mine.path.catch(() => {});
      }
      throw why;
    }
  }

  // Runs the command before a click needs it. It refuses nothing and says nothing: after a
  // failure, the next start runs the command itself and says why.
  function check(computer?: ComputerId) {
    const path = written(computer);
    const mine = tries.get(computer);
    if (!mine) return void path.catch(() => {});
    mine.checking = (async () => {
      let launcher: string;
      try {
        launcher = await path;
      } catch {
        // The next start writes the files again.
        if (mine.failedAt === undefined && tries.get(computer) === mine)
          tries.delete(computer);
        return;
      }
      try {
        const { run } = computer
          ? computers!.link(computer)!
          : { run: runHere };
        await reaches(run, launcher, join(dirname(launcher), noKey));
        mine.reachedAt = now();
      } catch {
        mine.reachedAt = undefined;
      }
    })();
  }

  // For each place where an agent can work. Nobody waits for it, and one that is away refuses.
  function keepReady() {
    const others = (computers?.saved() ?? []).map(({ id }) => id);
    for (const id of [undefined, ...others]) {
      const since = (id && computers!.link(id)?.state().since) ?? "";
      const last = checks.get(id);
      if (last?.since === since && now() - last.at < isFresh) continue;
      checks.set(id, { since, at: now() });
      void check(id);
    }
  }

  let installed: LinkState | undefined;
  return {
    at,
    keepReady,
    // For the terminal of the owner. Only the installed version does this.
    async install() {
      const launcher = await at().catch(() => undefined);
      installed = launcher
        ? link(home, launcher)
        : {
            path: "~/.local/bin/ducky",
            problem:
              "The command of Ducky cannot run on this Mac, so it was not installed. Restart Ducky to try again.",
          };
    },
    // Undefined when this Ducky installs none, or did not finish yet.
    installed: () => installed,
  };
}
