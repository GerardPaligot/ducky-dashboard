import { performance } from "node:perf_hooks";
import { type SQLInputValue } from "node:sqlite";
import { Duplex } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { z } from "zod";
import { type ComputerId } from "../../shared/places.ts";
import { isPage, waits, patience } from "../sources/cache.ts";
import { ComputerAway, ComputerSlow } from "./away.ts";
import { type Disk } from "./disk.ts";
import { diskOver } from "./disk-there.ts";
import { type Run } from "./run.ts";
import {
  listing,
  partOf,
  type Pulse,
  pulseLimit,
  reportSlow,
  type SlowQuestion,
} from "./slow-log.ts";
import { helper, type Child, type Reason } from "./ssh.ts";
import { joinedLeast, type Way } from "./way.ts";

// One connection to another computer, with the helper of Ducky at its end. Everything here has
// paths without the name of the computer.

export type LinkState = {
  // `missing` when it answers, and lacks what the helper needs.
  kind: "connecting" | "ready" | "away" | "missing";
  // Since when it is so.
  since: string;
  reason?: Reason;
};

const hello = z.object({
  home: z.string().startsWith("/"),
  platform: z.string(),
  path: z.string(),
  // Whether Ducky used this account under the ID of this computer before.
  knows: z.boolean().default(false),
});

const listening = z.object({ socket: z.string(), keys: z.string() });

// What Ducky knows about a computer once it answers.
export type There = z.infer<typeof hello> & z.infer<typeof listening>;

export type Row = Record<string, string | number | null>;

export type Query = (
  path: string,
  sql: string,
  values?: SQLInputValue[],
) => Promise<Row[]>;

export interface Link {
  readonly computer: ComputerId;
  readonly run: Run;
  readonly disk: Disk;
  // One SELECT on a SQLite file.
  readonly query: Query;
  // Fails when something has the new name.
  rename(from: string, to: string): Promise<void>;
  state(): LinkState;
  // Undefined until it answered once.
  there(): There | undefined;
  // A small question now. Undefined when the connection is lost.
  pulse(): Promise<Pulse | undefined>;
  // Tries to connect now, when it does not answer.
  again(): void;
  close(): void;
}

export type Events = {
  changed(): void;
  // An agent there reached Ducky.
  connected(stream: Duplex): void;
  // A question reached its limit, or its answer came after that.
  slow?(question: SlowQuestion): void;
};

// The first connection takes a moment, with the login shell there. A computer that joined needs
// one too, to call again after the last connection.
export async function settled(link: Link) {
  link.again();
  const start = Date.now();
  const isSoon = () => {
    const { kind, reason } = link.state();
    const most =
      kind === "connecting" ? 30_000 : reason === "asleep" ? 15_000 : 0;
    return Date.now() - start < most;
  };
  while (isSoon()) await new Promise((resolve) => setTimeout(resolve, 100));
  return link.state();
}

export type Ask = (
  op: string,
  args: Record<string, unknown>,
  limits?: { timeout?: number; signal?: AbortSignal },
) => Promise<unknown>;

const answer = z.union([
  z.object({ id: z.number(), ok: z.unknown() }),
  z.object({ id: z.number(), error: z.object({ name: z.string() }) }),
  z.object({ open: z.number() }),
  z.object({ conn: z.number(), data: z.string() }),
  z.object({ end: z.number() }),
  // The service of a joined computer says these two.
  z.object({ joined: z.number() }),
  z.object({ exit: z.number().nullable() }),
]);

const mostConnections = 16;
const part = 64 * 1024;
// An answer has 64 MB at most, and nothing else has a longer line.
const longest = 70 * 1024 * 1024;

export const defaults = {
  // In seconds. The last one repeats.
  retries: [1, 2, 4, 8, 15, 30],
  // How long the helper can take to begin. A login shell is a part of it.
  begins: 25_000,
  // How long a question can take that has no limit of its own.
  answers: 60_000,
  page: patience,
};

const packed = (text: string | Buffer) => Buffer.from(text).toString("base64");

// The other side can read its input in any encoding, so this has only ASCII.
const lineOf = (message: object | string) =>
  JSON.stringify(message).replace(
    /[^\x00-\x7e]/g,
    (sign) => "\\u" + sign.charCodeAt(0).toString(16).padStart(4, "0"),
  ) + "\n";

const failed = (code: string) =>
  Object.assign(Error("The other computer could not do it: " + code), { code });

const ran = z.object({
  code: z.number().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  signal: z.string().optional(),
  killed: z.boolean().optional(),
  name: z.string().optional(),
});

export function createLink(
  computer: ComputerId,
  way: Way,
  events: Events,
  times = defaults,
  // Only asks which computer it is, and changes nothing there.
  isTrial = false,
): Link {
  let state: LinkState = {
    kind: "connecting",
    since: new Date().toISOString(),
  };
  let there: There | undefined;
  let closed = false;
  let tries = 0;
  let retry: NodeJS.Timeout | undefined;
  // What the current connection is, so that an older one can change nothing any more.
  let current: { child: Child; lost(reason: Reason): void } | undefined;
  let send: ((message: object) => void) | undefined;

  let next = 0;
  const asked = new Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();
  // The questions that reached their limit, each with what reports its answer.
  const late = new Map<number, () => void>();
  const streams = new Map<number, Duplex>();

  function become(kind: LinkState["kind"], reason?: Reason) {
    if (state.kind === kind && state.reason === reason) return;
    state = { kind, reason, since: new Date().toISOString() };
    events.changed();
  }

  // A question is never sent again by itself, because the first one can have changed something.
  const question = (
    op: string,
    args: Record<string, unknown>,
    { signal, timeout = times.answers }: Parameters<Ask>[2] = {},
    // The small question says nothing about itself.
    isPulse = false,
  ) =>
    new Promise<unknown>((resolve, reject) => {
      const sending = send;
      if (!sending) return reject(new ComputerAway(computer));
      const id = ++next;
      const limit = isPage() ? times.page : timeout;
      const start = Date.now();
      const open = { part: partOf(op, args) };
      const list = isPulse ? undefined : listing.getStore();
      list?.add(open);
      const cancel = () => {
        sending({ cancel: id });
        done(() =>
          reject(
            Object.assign(Error("Stopped"), {
              ...{ name: "AbortError", code: "ABORT_ERR" },
            }),
          ),
        );
      };
      const timer = setTimeout(() => {
        done(() => reject(new ComputerSlow(computer)));
        const { slow } = events;
        if (isPulse || !slow) return;
        late.set(id, reportSlow(slow, { ...open, start, limit }, pulse));
      }, limit);
      const done = (end: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        asked.delete(id);
        list?.delete(open);
        end();
      };
      asked.set(id, {
        resolve: (value) => done(() => resolve(value)),
        reject: (error) => done(() => reject(error)),
      });
      sending({ id, op, args });
      if (signal?.aborted) return cancel();
      signal?.addEventListener("abort", cancel, { once: true });
    });

  const ask: Ask = (op, args, limits) =>
    state.kind === "ready"
      ? question(op, args, limits)
      : Promise.reject(new ComputerAway(computer));

  // The limit of the page that waits is not for this one.
  const measure = () =>
    waits.exit(async (): Promise<Pulse | undefined> => {
      if (state.kind !== "ready") return undefined;
      const connection = current;
      const start = Date.now();
      const loop = performance.eventLoopUtilization();
      // An answer waits while Ducky does something else, which says nothing about SSH.
      const taken = () => {
        const busy = performance.eventLoopUtilization(loop).active;
        return { ms: Math.max(0, Date.now() - start - busy), busy };
      };
      try {
        await question("ping", {}, { timeout: pulseLimit }, true);
        return taken();
      } catch {
        return current === connection
          ? { ...taken(), isOver: true }
          : undefined;
      }
    });
  // The questions that are late together share one.
  let measuring: ReturnType<typeof measure> | undefined;
  const pulse = () =>
    (measuring ??= measure().finally(() => (measuring = undefined)));

  function open(id: number) {
    const sending = send!;
    if (streams.size >= mostConnections)
      return sending({ conn: id, end: true });
    let isOver = false;
    const end = () => {
      if (isOver) return;
      isOver = true;
      sending({ conn: id, end: true });
    };
    const stream = new Duplex({
      read() {},
      write(data: Buffer, _, ready) {
        for (let at = 0; at < data.length; at += part)
          sending({ conn: id, data: packed(data.subarray(at, at + part)) });
        ready();
      },
      final(ready) {
        end();
        ready();
      },
      destroy(error, ready) {
        end();
        streams.delete(id);
        ready(error);
      },
    });
    // A connection that breaks is the business of the agent that opened it.
    stream.on("error", () => {});
    streams.set(id, stream);
    events.connected(stream);
  }

  function hear(line: string, lost: (reason: Reason) => void) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      // Such as what the shell of the account writes at each login.
      return;
    }
    const { data } = answer.safeParse(value);
    if (!data) return;
    if ("joined" in data) {
      if (data.joined < joinedLeast) lost("old");
    } else if ("exit" in data) lost(data.exit === 127 ? "python" : "silent");
    else if ("open" in data) open(data.open);
    else if ("conn" in data)
      streams.get(data.conn)?.push(Buffer.from(data.data, "base64"));
    else if ("end" in data) streams.get(data.end)?.push(null);
    else {
      // An answer that comes too late has nobody who waits for it.
      const report = late.get(data.id);
      late.delete(data.id);
      // The helper can have stopped the command at its own limit, which is no answer.
      if (report && !("ok" in data && ran.safeParse(data.ok).data?.killed))
        report();
      if ("error" in data) asked.get(data.id)?.reject(failed(data.error.name));
      else asked.get(data.id)?.resolve(data.ok);
    }
  }

  // The limit of the page that wanted it is not for the connection.
  const connect = () => waits.exit(begin);

  function begin() {
    clearTimeout(retry);
    if (closed || current) return;
    let isLost = false;
    let said = "";
    const lost = (reason: Reason) => {
      if (isLost) return;
      isLost = true;
      clearTimeout(slow);
      // One that Ducky closes first cleans up at its end.
      if (closed) setTimeout(() => child.kill(), 5000).unref();
      else child.kill();
      current = undefined;
      send = undefined;
      for (const one of [...asked.values()])
        one.reject(new ComputerAway(computer));
      late.clear();
      for (const stream of [...streams.values()]) stream.destroy();
      if (closed) return;
      const seconds =
        times.retries[Math.min(tries++, times.retries.length - 1)];
      retry = setTimeout(connect, seconds * 1000);
      retry.unref();
      // One that lacks something still lacks it while it is not connected.
      if (reason === "asleep" && state.kind === "missing") return;
      become(
        reason === "python" || reason === "old" ? "missing" : "away",
        reason,
      );
    };
    const slow = setTimeout(() => lost("silent"), times.begins);
    const child = way.open();
    current = { child, lost };
    child.on("error", () => lost("ssh"));
    child.on("close", (code) => lost(way.reason(code, said)));
    // It can end at any moment, and `close` says so.
    child.stdin.on("error", () => {});
    child.stderr.on("data", (data: Buffer) => {
      said = (said + data).slice(-4096);
    });
    const text = new StringDecoder("utf8");
    let parts: string[] = [];
    let size = 0;
    child.stdout.on("data", (data: Buffer) => {
      if (isLost) return;
      const [first, ...rest] = text.write(data).split("\n");
      parts.push(first);
      size += first.length;
      if (size > longest) return lost("silent");
      for (const piece of rest) {
        hear(parts.join(""), lost);
        if (isLost) return;
        parts = [piece];
        size = piece.length;
      }
    });
    send = (message) => void (isLost || child.stdin.write(lineOf(message)));
    child.stdin.write(lineOf(helper()));
    void (async () => {
      const said = hello.parse(await question("hello", { computer }));
      const where = isTrial
        ? { socket: "", keys: "" }
        : listening.parse(await question("listen", { computer }));
      if (isLost) return;
      clearTimeout(slow);
      there = { ...said, ...where };
      tries = 0;
      become("ready");
    })().catch(() => lost("silent"));
  }
  connect();

  const again = () => {
    if (closed || state.kind === "ready") return;
    tries = 0;
    connect();
  };
  const deafen = way.listen?.(again);

  const run: Run = async ({ signal, stdin, timeout, ...command }) => {
    const start = Date.now();
    const { code, name, stderr, stdout, ...end } = ran.parse(
      await ask(
        "run",
        {
          ...{ ...command, timeout },
          stdin: stdin === undefined ? undefined : packed(stdin),
        },
        // The helper stops the command itself, and its answer needs a moment more.
        { signal, timeout: timeout ? timeout + 15_000 : 24 * 3_600_000 },
      ),
    );
    const found = {
      stdout: Buffer.from(stdout, "base64").toString("utf8"),
      stderr: Buffer.from(stderr, "base64").toString("utf8"),
    };
    if (code === 0 && !name && !end.killed) return found;
    // The helper ended it at its own limit, so no question here was late.
    if (end.killed && events.slow)
      reportSlow(events.slow, { part: partOf("run", command), start }, pulse);
    throw Object.assign(Error("A command on another computer failed"), {
      ...{
        code: name ?? code,
        killed: !!end.killed,
        signal: end.signal ?? null,
      },
      ...found,
    });
  };

  return {
    ...{ computer, run, disk: diskOver(ask) },
    query: (path, sql, values = []) =>
      ask("query", { path, sql, values }) as Promise<Row[]>,
    rename: async (from, to) => void (await ask("rename", { from, to })),
    state: () => state,
    there: () => there,
    ...{ pulse, again },
    close() {
      closed = true;
      deafen?.();
      clearTimeout(retry);
      // The helper then lets a running command end, and stops.
      current?.child.stdin.end();
      current?.lost("silent");
    },
  };
}
