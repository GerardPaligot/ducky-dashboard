import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { repository } from "../config.ts";
import { Refusal } from "../refusal.ts";
import { type Read } from "./run.ts";

// Everything that Ducky reads from, with the name that the page gives it.
const services = {
  GitHub: { command: "gh", access: "Check gh auth status." },
  Asana: {
    command: "asana-cli",
    access: "Check asana-cli and its Keychain access.",
  },
  "Play Console": { command: "uv", access: "Check Play ADC access." },
  Paseo: {
    command: "paseo",
    access: "Check the local Paseo daemon and CLI.",
    tool: true,
  },
  Orca: {
    command: "orca",
    access: "Check the local Orca app and CLI.",
    tool: true,
  },
} satisfies Record<string, { command: string; access: string; tool?: true }>;

export type Service = keyof typeof services;

// What the log calls each reason.
const reasons = {
  slow: "too slow",
  limit: "limit reached",
  signedOut: "signed out",
  denied: "access refused",
  offline: "no network",
  missing: "command not found",
  failed: "another failure",
};

type Reason = keyof typeof reasons;

// GitHub allows a number of requests for each hour. `until` is absent when it does
// not say when they start again.
export class LimitReached extends Error {
  readonly until?: number;
  constructor(until?: number) {
    super("Limit reached");
    this.until = until;
  }
}

// GitHub still answers for the old name of a repository, but with its new one.
export class RepositoryRenamed extends Error {
  constructor() {
    super("Repository renamed");
  }
}

const said = (error: unknown) =>
  error instanceof Error && "stderr" in error ? String(error.stderr) : "";

function reasonOf(error: unknown, service: Service): Reason {
  if (error instanceof LimitReached) return "limit";
  const { code, killed, signal } = (error ?? {}) as {
    code?: unknown;
    killed?: boolean;
    signal?: unknown;
  };
  if (code === "ENOENT") return "missing";
  // Node stopped it at its time limit. Too much output has a code.
  if (killed && signal && typeof code !== "string") return "slow";
  const text = said(error);
  if (/rate limit|HTTP 429/i.test(text)) return "limit";
  // What a local tool says about a connection is not about the network.
  if ("tool" in services[service]) return "failed";
  if (
    /gh auth login|HTTP 401|bad credentials|not logged in|sign in with|ADC unavailable|keychain/i.test(
      text,
    )
  )
    return "signedOut";
  // GitHub stops a query after some seconds, and its answer can then be cut off.
  if (/timed? ?out|HTTP 504|unexpected end of JSON input/i.test(text))
    return "slow";
  if (
    /error connecting to|dial tcp|no such host|network is (unreachable|down)|could not resolve host|connection (refused|reset)|ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|nodename nor servname/i.test(
      text,
    )
  )
    return "offline";
  if (
    /HTTP 40[34]|could not resolve to a repository|not accessible|SAML/i.test(
      text,
    )
  )
    return "denied";
  return "failed";
}

// The service answered that something does not exist, which is not a failure.
const isAnswer = (error: unknown) =>
  /Asana API returned HTTP 40[34]\b|could not resolve to an? (?!repository)|has disabled issues/i.test(
    said(error),
  );

// The service answered that this account cannot read it, or not with this name. It will
// say so each time, so it is no outage.
export const isRefused = (service: Service, error: unknown) =>
  error instanceof RepositoryRenamed || reasonOf(error, service) === "denied";

const clock = (time: number) =>
  new Date(time).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

function ago(time: number) {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  const [count, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 48 * 60
        ? [Math.round(minutes / 60), "hour"]
        : [Math.round(minutes / 1440), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

const folderMissing =
  "The folder in DUCKY_REPOSITORY is missing. Restore it, or change the setting and restart Ducky.";

// What to check when a service does not answer.
export const help = (service: Service) =>
  existsSync(repository) ? services[service].access : folderMissing;

function sentence(service: Service, error: unknown, what?: string) {
  const { command, access, ...rest } = services[service];
  switch (reasonOf(error, service)) {
    case "slow":
      return `${service} did not answer in time.`;
    case "limit": {
      const until = error instanceof LimitReached && error.until;
      return `The limit of ${service} is reached${until ? " until " + clock(until) : ""}.`;
    }
    case "signedOut":
      return `${service} needs you to sign in. ${access}`;
    case "denied":
      return `${service} refused the access${what ? " to " + what : ""}. ${access}`;
    case "offline":
      return `Ducky could not reach ${service}. The network does not answer.`;
    case "missing":
      return existsSync(repository)
        ? `The command ${command} was not found.`
        : folderMissing;
    case "failed":
      return "tool" in rest
        ? `${service} answered with an error. ${access}`
        : `${service} answered with an error.`;
  }
}

// Why a read failed, for the owner. `readAt` is the time of the older answer that
// stands for it, and `what` names what was read.
export function explain(
  service: Service,
  error: unknown,
  { readAt, what }: { readAt?: number; what?: string } = {},
) {
  if (error instanceof Refusal) return error.message;
  const older = readAt ? ` This data was read ${ago(readAt)}.` : "";
  return sentence(service, error, what) + older;
}

// A read that is not tried again for this long is not a failure any more.
const forgotten = 600_000;

// Writes when a failure starts and when it ends, and nothing about what was read.
export function createFailureLog(
  write: (line: string) => void = (line) => void process.stderr.write(line),
) {
  type Outage = { since: number; count: number; reads: Map<string, number> };
  const outages = new Map<Service, Map<Reason, Outage>>();
  // One failure passes through several functions.
  const written = new WeakSet<object>();
  const digest = (key: string) =>
    createHash("sha1").update(key).digest("base64");
  const line = (service: Service, text: string) =>
    write(`${new Date().toISOString()} ${service} · ${text}\n`);
  return {
    // Something else that the owner may have to explain later.
    note: (text: string) => write(`${new Date().toISOString()} ${text}\n`),
    // `key` names the read, to know when the same one works again.
    failed(service: Service, key: string, error: unknown, ms: number) {
      if (error instanceof Refusal) return;
      if (typeof error === "object" && error) {
        if (written.has(error)) return;
        written.add(error);
      }
      const reason = reasonOf(error, service);
      const known = outages.get(service) ?? new Map<Reason, Outage>();
      outages.set(service, known);
      let outage = known.get(reason);
      if (!outage) {
        outage = { since: Date.now(), count: 0, reads: new Map() };
        known.set(reason, outage);
        line(service, `${reasons[reason]} · ${(ms / 1000).toFixed(1)} s`);
      }
      outage.count++;
      if (outage.reads.size < 1000) outage.reads.set(digest(key), Date.now());
    },
    worked(service: Service, key: string) {
      const known = outages.get(service);
      if (!known?.size) return;
      const name = digest(key);
      for (const [reason, { since, count, reads }] of known) {
        reads.delete(name);
        for (const [read, at] of reads)
          if (Date.now() - at > forgotten) reads.delete(read);
        if (reads.size) continue;
        known.delete(reason);
        const seconds = Math.round((Date.now() - since) / 1000);
        line(
          service,
          `works again · ${reasons[reason]} for ${seconds} s, ${count} ${count === 1 ? "time" : "times"}`,
        );
      }
    },
  };
}

export type FailureLog = ReturnType<typeof createFailureLog>;

const serviceOf = (command: string): Service | undefined =>
  command === "gh"
    ? "GitHub"
    : command === "uv"
      ? "Play Console"
      : command.endsWith("/asana-agent")
        ? "Asana"
        : undefined;

// GitHub counts the requests of its two interfaces apart.
const poolOf = ([first, second]: string[]) =>
  first === "api" && second !== "graphql" ? "core" : "graphql";

// Without an end, GitHub asks to wait a minute, then longer each time.
const shortestWait = 60_000;
const longestWait = 900_000;

// Logs the commands that fail, and holds the ones for GitHub while its limit lasts.
export function guard(run: Read, log: FailureLog): Read {
  type Limit = { ends: number; until?: number; wait: number };
  const limits = new Map<string, Limit>();
  const asking = new Map<string, Promise<Limit>>();
  // This request does not count in the limit.
  async function findEnd(pool: string): Promise<Limit> {
    const wait = Math.min(
      (limits.get(pool)?.wait ?? shortestWait / 2) * 2,
      longestWait,
    );
    const answer = await run("gh", ["api", "rate_limit"]).catch(() => null);
    const { remaining, reset } =
      (
        answer as {
          resources?: Record<string, { remaining?: number; reset?: number }>;
        } | null
      )?.resources?.[pool] ?? {};
    const until =
      remaining === 0 && reset && reset * 1000 > Date.now()
        ? reset * 1000
        : undefined;
    return { until, wait, ends: until ?? Date.now() + wait };
  }
  async function reach(pool: string) {
    // Another command that ran at the same time has already asked.
    const reached = limits.get(pool);
    if (reached && Date.now() < reached.ends)
      return new LimitReached(reached.until);
    const known = asking.get(pool) ?? findEnd(pool);
    asking.set(pool, known);
    try {
      const limit = await known;
      limits.set(pool, limit);
      return new LimitReached(limit.until);
    } finally {
      asking.delete(pool);
    }
  }
  return async (command, args) => {
    const service = serviceOf(command);
    if (!service) return run(command, args);
    const pool = service === "GitHub" ? poolOf(args) : undefined;
    const limit = pool && limits.get(pool);
    if (limit && Date.now() < limit.ends) throw new LimitReached(limit.until);
    const key = args.join("\0");
    const start = Date.now();
    try {
      const answer = await run(command, args);
      // One that started before the limit says nothing about its end.
      if (limit && limits.get(pool) === limit) limits.delete(pool);
      log.worked(service, key);
      return answer;
    } catch (error) {
      const ms = Date.now() - start;
      if (isAnswer(error)) {
        log.worked(service, key);
        throw error;
      }
      const problem =
        pool && reasonOf(error, service) === "limit"
          ? await reach(pool)
          : error;
      log.failed(service, key, problem, ms);
      throw problem;
    }
  };
}
