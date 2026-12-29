import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { type Service as Source } from "../../services/contract.ts";
import { services } from "../../services/index.ts";
import { repository } from "../config.ts";
import { Refusal } from "../refusal.ts";

type Known = Pick<Source, "access" | "command" | "name" | "says" | "tool">;

// Everything that Ducky reads from, with the name that the page gives it.
const all = (): Known[] => [
  ...services,
  {
    name: "Paseo",
    command: "paseo",
    access: "Check the local Paseo daemon and CLI.",
    tool: true,
  },
  {
    name: "Orca",
    command: "orca",
    access: "Check the local Orca app and CLI.",
    tool: true,
  },
];

// The name of a service.
export type Service = string;

const known = (name: Service) => all().find((s) => s.name === name)!;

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

// A service can allow a number of requests for each hour. `until` is absent when it does
// not say when they start again.
export class LimitReached extends Error {
  readonly until?: number;
  constructor(until?: number) {
    super("Limit reached");
    this.until = until;
  }
}

// The service still answers for the old name of a repository, but with its new one.
export class RepositoryRenamed extends Error {
  constructor() {
    super("Repository renamed");
  }
}

export const said = (error: unknown) =>
  error instanceof Error && "stderr" in error ? String(error.stderr) : "";

export function reasonOf(error: unknown, service: Service): Reason {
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
  const { says = {}, tool } = known(service);
  // What a local tool says about a connection is not about the network.
  if (tool) return "failed";
  if (
    says.signedOut?.test(text) ||
    /HTTP 401|bad credentials|not logged in|sign in with|keychain/i.test(text)
  )
    return "signedOut";
  // A service can stop a query after some seconds, and its answer can then be cut off.
  if (/timed? ?out|HTTP 504|unexpected end of JSON input/i.test(text))
    return "slow";
  if (
    /error connecting to|dial tcp|no such host|network is (unreachable|down)|could not resolve host|connection (refused|reset)|ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|nodename nor servname/i.test(
      text,
    )
  )
    return "offline";
  if (says.denied?.test(text) || /HTTP 40[34]|not accessible/i.test(text))
    return "denied";
  return "failed";
}

// The service answered that something does not exist, which is not a failure.
export const isAnswer = (service: Service, error: unknown) =>
  !!known(service).says?.absent?.test(said(error));

// The service answered that this account cannot read it, or not with this name. It will
// say so each time, so it is no outage.
export const isRefused = (service: Service, error: unknown) =>
  error instanceof RepositoryRenamed || reasonOf(error, service) === "denied";

export const clock = (time: number) =>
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
  existsSync(repository) ? known(service).access : folderMissing;

function sentence(service: Service, error: unknown, what?: string) {
  const { access, command, tool } = known(service);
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
      return tool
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
      const reasonsNow = outages.get(service) ?? new Map<Reason, Outage>();
      outages.set(service, reasonsNow);
      let outage = reasonsNow.get(reason);
      if (!outage) {
        outage = { since: Date.now(), count: 0, reads: new Map() };
        reasonsNow.set(reason, outage);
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
