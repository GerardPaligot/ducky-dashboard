import { existsSync, mkdirSync, realpathSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { type Duplex } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../../testing/folder.ts";
import {
  noSsh,
  onlyThere,
  type SavedComputer,
} from "../../shared/schema/computers.ts";
import { type Git } from "../git.ts";
import { createRepositories } from "../repositories.fixture.ts";
import { openSettings } from "../storage/settings.ts";
import { ComputerAway, ComputerSlow } from "./away.ts";
import { type Disk, diskHere, failure, type Part } from "./disk.ts";
import { openComputers } from "./index.ts";
import { type Events, type Link, type LinkState, type Row } from "./link.ts";
import { type Command } from "./run.ts";

// Another computer, for the tests. Its disk is a temporary folder, so one of its paths can have
// other content than the same path on this Mac. Its Git is a repository in memory.

export const linux: SavedComputer = {
  id: "computer-1a2b3c4d",
  name: "The Linux computer",
  ssh: "linux",
  on: true,
  orca: "pairing",
  paseo: true,
};

// The same one, which joined with a link and never had SSH.
export const joinedLinux: SavedComputer = {
  ...linux,
  ...{ ssh: noSsh, pairing: "p".repeat(22), orca: onlyThere },
};

type Program = (command: Command) => unknown;

const has = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

// The same value, whose texts that are paths went through `change`.
function each(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (value instanceof Map)
    return new Map(
      [...value].map(([key, v]) => [each(key, change), each(v, change)]),
    );
  if (value instanceof Set)
    return new Set([...value].map((v) => each(v, change)));
  if (Array.isArray(value)) return value.map((v) => each(v, change));
  if (has(value) && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, each(v, change)]),
    );
  return value;
}

export function pretend(saved = linux) {
  const computer = saved.id;
  const top = realpathSync(folder("far"));
  // Where a path of that computer is on this Mac, and the other way around.
  const real = (path: string) => (path.startsWith("/") ? top + path : path);
  const shown = (path: string) => path.replaceAll(top + "/", "/");

  const state = {
    kind: "ready" as LinkState["kind"],
    since: new Date(0).toISOString(),
    reason: undefined as LinkState["reason"],
    // Before each answer.
    wait: undefined as Promise<void> | undefined,
    // The next command does its work, or not, and nobody hears the answer. With "late", only
    // the answer comes too late.
    lost: undefined as "after" | "before" | "late" | undefined,
    // The answers to these questions come too late.
    late: undefined as RegExp | undefined,
    // What a trial finds there: whether Ducky knows this account. Undefined without an answer.
    knows: true as boolean | undefined,
    // The computers that a trial asked.
    trials: [] as SavedComputer[],
    // What was asked, to see that nothing was.
    asked: [] as string[],
  };
  let events: Events | undefined;
  let isClosed = false;

  async function ask<T>(what: string, answer: () => Promise<T> | T) {
    const check = () => {
      if (isClosed || state.kind !== "ready") throw new ComputerAway(computer);
    };
    check();
    state.asked.push(what);
    await state.wait;
    check();
    if (state.late?.test(what)) throw new ComputerSlow(computer);
    return answer();
  }

  const disk = Object.fromEntries(
    Object.entries(diskHere).map(([name, method]) => [
      name,
      (...args: unknown[]) =>
        ask(name, async () => {
          // Its links lead to its own paths, so nothing may follow one to this Mac.
          const own = ["append", "rows", "write"].includes(name)
            ? 1
            : args.length;
          const given = args.map((arg, i) => (i < own ? each(arg, real) : arg));
          if (name === "makeTemp") {
            mkdirSync(real("/tmp"), { recursive: true });
            const path = `/tmp/${args[1] as string}${crypto.randomUUID()}`;
            mkdirSync(real(path), { mode: 0o700 });
            return path;
          }
          const found = await (
            method as (...args: unknown[]) => Promise<unknown>
          )(...given);
          if (name === "real") return shown(found as string);
          // Git writes a path of its own computer in this file.
          if (name === "read" && String(args[0]).endsWith("/gitdir")) {
            const { bytes, ...rest } = found as Part;
            return { ...rest, bytes: Buffer.from(shown(String(bytes))) };
          }
          return found;
        }),
    ]),
  ) as unknown as Disk;

  const repositories = createRepositories();
  const git = new Proxy(repositories.git, {
    get(target, name) {
      const question: unknown = Reflect.get(target, name);
      if (typeof question !== "function") return question;
      if (name === "openStore")
        return (root: string, store: string, signal: AbortSignal) =>
          target.openStore(real(root), real(store), signal);
      return (...args: unknown[]) =>
        ask("git " + String(name), async () =>
          each(
            await question.apply(
              target,
              args.map((a) => each(a, real)),
            ),
            shown,
          ),
        );
    },
  }) as Git;

  const programs: Record<string, Program> = {
    // Only what Ducky uses of it.
    mv({ argv: [, how, from, to, ...more] }) {
      if (how !== "-f" || more.length) throw Error("Not known here: mv");
      renameSync(real(from), real(to));
      return "";
    },
  };
  const run: Link["run"] = (command) => {
    const lost = state.lost;
    state.lost = undefined;
    return ask(command.argv.join(" "), async () => {
      if (lost === "before") throw new ComputerAway(computer);
      const program = programs[command.argv[0]];
      if (!program) throw failure("ENOENT");
      const answer = await program(command);
      if (lost === "late") throw new ComputerSlow(computer);
      if (lost) throw new ComputerAway(computer);
      const stdout =
        typeof answer === "string" ? answer : JSON.stringify(answer);
      return { stdout, stderr: "" };
    });
  };

  const home = "/account";
  mkdirSync(real(home));
  const agents = `${home}/.ducky-agents/${computer}`;
  const there = {
    ...{ home, platform: "linux", path: "/usr/bin", knows: true },
    ...{ socket: agents + "/ducky.sock", keys: agents + "/keys" },
  };
  mkdirSync(real(there.keys), { recursive: true, mode: 0o700 });

  const link: Link = {
    ...{ computer, disk, run },
    query: (path, sql, values = []) =>
      ask("query", () => {
        if (!existsSync(real(path))) throw failure("ENOENT");
        const db = new DatabaseSync(real(path), { readOnly: true });
        try {
          return db.prepare(sql).all(...values) as Row[];
        } catch {
          throw failure("ESQLITE");
        } finally {
          db.close();
        }
      }),
    state: () => ({
      ...{ kind: state.kind, reason: state.reason, since: state.since },
    }),
    there: () => there,
    pulse: async () =>
      state.kind === "ready" ? { ms: 0, busy: 0 } : undefined,
    rename: (from, to) =>
      ask("rename", async () => {
        if (existsSync(real(to))) throw failure("EEXIST");
        renameSync(real(from), real(to));
      }),
    again() {},
    close: () => void (isClosed = true),
  };

  return {
    ...{ computer, git, link, programs, repositories, saved, state, there },
    // On this Mac, for what a test puts there.
    path: real,
    folder(path: string) {
      mkdirSync(real(path), { recursive: true });
      return path;
    },
    database(path: string) {
      mkdirSync(dirname(real(path)), { recursive: true });
      return new DatabaseSync(real(path));
    },
    open(events_: Events, isTrial = false, asked = saved): Link {
      if (isTrial) {
        state.trials.push(asked);
        const { knows } = state;
        const kind = knows === undefined ? ("away" as const) : "ready";
        return {
          ...link,
          state: () => ({ kind, since: state.since }),
          there: () => ({ ...there, knows: !!knows }),
          close() {},
        };
      }
      events = events_;
      isClosed = false;
      return link;
    },
    become(kind: LinkState["kind"]) {
      state.kind = kind;
      state.since = new Date().toISOString();
      events?.changed();
    },
    // What the checks ask of any computer.
    ready() {
      programs.git = () => "git version 2.50.0";
      programs.claude = () => ({ loggedIn: true, email: "me@example.com" });
    },
    connect: (stream: Duplex) => events!.connected(stream),
  };
}

export type Pretend = ReturnType<typeof pretend>;

// The computers of Ducky, when this one is the only other one.
export const computersWith = (there: Pretend) => {
  const computers = openComputers(
    openSettings(),
    (saved, events, isTrial) => there.open(events, isTrial, saved),
    () => there.git,
  );
  computers.change(() => [there.saved]);
  return computers;
};
