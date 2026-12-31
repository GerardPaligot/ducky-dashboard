import { AsyncLocalStorage } from "node:async_hooks";

// What Ducky reads by itself, and why it reads anything else.

// A new feature that reads by itself is a line here, or a part of one of these.
export const refreshes = {
  work: { withPage: 15, without: 60, reads: "tasks at work" },
  project: { withPage: 15, without: undefined, reads: "one project" },
  reviews: { withPage: 60, without: 60, reads: "one request" },
} as const;

export type RefreshName = keyof typeof refreshes;

export type Why =
  // With `since` after a click on Refresh. `unanswered` gets what took too long for it.
  | ({
      kind: "refresh";
      name: RefreshName;
      projectId?: string;
    } & Partial<Click>)
  // An engine, before it starts, sends or merges, or for the number it waits for. Without
  // a project while it goes over its own records, which can be of several.
  | { kind: "decision"; projectId?: string }
  // The owner opened or clicked something.
  | { kind: "click"; projectId?: string };

export type Click = {
  // Nothing that was read before this stands for what is read now.
  since: number;
  unanswered: Set<string>;
};

export const why = new AsyncLocalStorage<Why>();

// How long a click waits for each read, before the older answer stands.
export const clickWait = 30_000;

// The click that asked for what is read now.
export function clicked(): Click | undefined {
  const reason = why.getStore();
  return reason?.kind === "refresh" && reason.since !== undefined
    ? { since: reason.since, unanswered: reason.unanswered! }
    : undefined;
}

type Watch = {
  // The projects of a folder or of a repository. Undefined when none is linked there.
  projectsOf: (where: string) => string[] | undefined;
  report: (line: string) => void;
};

let watch: Watch | undefined;

export function watchReads(next: Watch) {
  watch = next;
}

// Says when something is read that nobody gave a reason for, or for another project than
// the one of its reason. It refuses nothing.
export function checkRead(name: string, where?: string) {
  if (!watch) return;
  const reason = why.getStore();
  if (!reason)
    return watch.report(`A read without a reason: ${name}. This is a bug.`);
  if (reason.kind === "refresh" && !Object.hasOwn(refreshes, reason.name))
    return watch.report(
      `A read for an unknown refresh: ${name}. This is a bug.`,
    );
  const own = reason.projectId;
  let about: string[] | undefined;
  try {
    about = own && where ? watch.projectsOf(where) : undefined;
  } catch {
    // The list of the projects cannot be read. The read that runs must go on.
    return;
  }
  if (own && about && !about.includes(own))
    watch.report(`A read about another project: ${name}. This is a bug.`);
}
