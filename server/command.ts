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
import { isAway } from "./computers/away.ts";
import { diskHere, exists } from "./computers/disk.ts";
import { type Computers } from "./computers/index.ts";
import { type Link } from "./computers/link.ts";
import { runHere } from "./computers/run.ts";
import { openPrivate, quoted } from "../command/private-folder.ts";

const program = "ducky.mjs";
const limit = 10_000;
const leastNode = 22;

// Without a wait for the other work of the server.
async function pack() {
  const { outputFiles } = await build({
    entryPoints: [
      fileURLToPath(new URL("../command/index.ts", import.meta.url)),
    ],
    ...{ bundle: true, minify: true, write: false, logLevel: "silent" },
    // It works only in the folder of Ducky.
    external: ["*/join.ts"],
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
  socket,
}: {
  address: string;
  computers?: Pick<Computers, "link" | "saved">;
  dbPath: string;
  home: string;
  note: (text: string) => void;
  // The one of this computer.
  socket: string;
}) {
  let packed: Promise<string> | undefined;
  const code = () => (packed ??= pack());

  // Two files that the agents of one computer use, written again only when they change.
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
      // The launcher last, because it names the other one.
      for (const [path, content, mode] of [
        [file, await code(), 0o600],
        [launcher, text, 0o700],
      ] as const) {
        const draft = path + ".new";
        await disk.remove(draft);
        await disk.write(draft, content, mode);
        await run({ argv: ["mv", "-f", draft, path], timeout: limit });
      }
    await run({ argv: [launcher, "version"], timeout: limit });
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

  function failed(computer?: ComputerId) {
    const number =
      (computers?.saved() ?? []).findIndex((c) => c.id === computer) + 1;
    note(
      `The command of Ducky cannot run on ${number ? "computer " + number : "this Mac"}, so its agents use curl.`,
    );
  }

  // One try for each connection, which starts at the same time share. A failure counts too.
  const tries = new Map<
    ComputerId | undefined,
    { since: string; path: Promise<string | undefined> }
  >();

  // The path of the launcher where this agent works. Never rejects: without one, the agent
  // uses `curl`.
  function at(computer?: ComputerId): Promise<string | undefined> {
    const link = computer === undefined ? undefined : computers?.link(computer);
    const there = link?.there();
    // The write of the key refuses the start.
    if (computer !== undefined && !(link && there))
      return Promise.resolve(undefined);
    const since = link?.state().since ?? "";
    const known = tries.get(computer);
    if (known?.since === since) return known.path;
    const path = (
      link && there ? writeThere(link, there.keys, there.socket) : writeHere()
    ).catch((error: unknown) => {
      // It says nothing about the command.
      if (isAway(error)) {
        if (tries.get(computer) === mine) tries.delete(computer);
      } else failed(computer);
      return undefined;
    });
    const mine = { since, path };
    tries.set(computer, mine);
    return path;
  }

  let installed: LinkState | undefined;
  return {
    at,
    // For the terminal of the owner. Only the installed version does this.
    async install() {
      const launcher = await at();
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
