// What the page asks the dashboard, by name. Each parameter is a value of the address, and the
// body and the answer are those of the service. Only the dashboard knows where each one goes:
// see `command/dashboard/addresses.ts`.
export type Call = {
  method: "GET" | "POST";
  // Always there. They are a part of the address of the service.
  params?: readonly string[];
  // The others.
  query?: readonly string[];
};

const read = { method: "GET" } as const;
const change = { method: "POST" } as const;

export const pageCalls = {
  // The frame
  overview: { ...read, query: ["now"] },
  known: read,
  history: { ...read, query: ["of"] },
  project: { ...read, params: ["id"], query: ["now"] },
  task: { ...read, params: ["id", "task"] },
  pulls: { ...read, params: ["id"], query: ["now"] },
  update: read,
  "install-update": change,
  "change-repository": change,
  pair: change,
  devices: read,
  "pairing-key": change,
  "remove-device": change,
  notifications: read,
  "change-notifications": change,
  outside: { ...read, query: ["task"] },
  "confirm-outside": change,
  screenshot: { ...read, params: ["id"] },
  // Starts
  models: {
    ...read,
    query: ["orchestrator", "provider", "account", "computer"],
  },
  changes: { ...read, query: ["id", "file"] },
  setups: {
    ...read,
    query: [
      "computer",
      "orchestrator",
      "provider",
      "account",
      "model",
      "reasoning",
      "bot",
    ],
  },
  answer: { ...read, query: ["id"] },
  author: { ...read, params: ["id"], query: ["pr"] },
  worktree: {
    ...read,
    params: ["id"],
    query: ["pr", "orchestrator", "computer"],
  },
  launch: change,
  act: change,
  chat: change,
  prompts: change,
  publish: change,
  "save-text": change,
  "finish-text": change,
  // Work in progress
  "merge-offer": { ...read, query: ["url", "project"] },
  merge: change,
  findings: { ...read, params: ["id"] },
  "change-workflow": change,
  "open-folder": change,
  design: { ...read, params: ["id"] },
  "change-design": change,
  "change-plan": change,
  "change-split": change,
  "can-stack": { ...read, query: ["sourceId"] },
  "roadmap-prompts": { ...read, params: ["id"] },
  "change-roadmap": change,
  result: { ...read, query: ["id"] },
  "change-result": change,
  talk: change,
  "end-task": change,
  star: change,
  refusals: { ...read, query: ["project"] },
  "seen-refusal": change,
  finish: change,
  "hide-quiet": change,
  "show-again": change,
  merged: { ...read, params: ["id"] },
  // Projects and worktrees
  "add-project": change,
  "pause-project": change,
  "remove-project": change,
  "change-services": change,
  folder: { ...read, query: ["path", "computer"] },
  "folder-commenter": { ...read, query: ["path"] },
  folders: { ...read, query: ["path", "computer"] },
  commenter: { ...read, params: ["id"] },
  "task-lists": { ...read, query: ["tracker", "q"] },
  "task-places": { ...read, query: ["tracker"] },
  "choose-place": change,
  "task-commands": { ...read, query: ["id"] },
  "save-commands": change,
  "try-commands": change,
  worktrees: { ...read, params: ["id"] },
  "worktree-check": read,
  "worktree-sizes": { ...read, query: ["all"] },
  "worktree-run": read,
  "keep-worktree": change,
  "remove-worktrees": change,
  "dismiss-removal": change,
  "rerun-checks": change,
  // Bots, teams, accounts and computers
  "change-bots": change,
  "change-team": change,
  "change-limit": change,
  plugins: read,
  "plugin-check": {
    ...read,
    query: [
      "account",
      "computer",
      "orchestrator",
      "profile",
      "provider",
      "sourceId",
    ],
  },
  "change-harness": change,
  accounts: {
    ...read,
    query: [
      "orchestrator",
      "provider",
      "project",
      "run",
      "computer",
      "account",
      "bot",
    ],
  },
  "choose-account": change,
  "stand-ins": { ...read, query: ["computer"] },
  "choose-stand-in": change,
  computers: read,
  "change-computer": change,
  "check-computer": change,
  clone: change,
  "choose-computer": change,
  relay: read,
  "use-relay": change,
  "remove-from-relay": change,
  tools: { ...read, query: ["orchestrator", "computer"] },
  "check-tool": change,
  // What the bots learn, results and costs
  "own-bot": { ...read, query: ["bot"] },
  skills: { ...read, query: ["project"] },
  trial: { ...read, query: ["id"] },
  "change-own-bot": change,
  corrections: { ...read, query: ["project", "works"] },
  "learned-rules": { ...read, query: ["project"] },
  "change-lesson": change,
  "team-lessons": { ...read, query: ["team"] },
  "change-team-lesson": change,
  principles: { ...read, query: ["project"] },
  "change-principles": change,
  "open-work": { ...read, query: ["project"] },
  "change-garden": change,
  "correct-goal": change,
  "bug-tests": { ...read, query: ["project", "bot"] },
  "change-bug-test": change,
  results: { ...read, query: ["project", "task", "pulls"] },
  suspects: { ...read, query: ["project", "pull"] },
  "judge-result": change,
  "task-costs": { ...read, query: ["project", "task"] },
  "project-costs": { ...read, query: ["project"] },
  quotas: read,
  events: { ...read, query: ["project"] },
} as const satisfies Record<string, Call>;

type Calls = typeof pageCalls;
export type PageCall = keyof Calls;

type Of<Method> = {
  [Name in PageCall]: Calls[Name] extends { method: Method } ? Name : never;
}[PageCall];
export type PageRead = Of<"GET">;
export type PageChange = Of<"POST">;

type Listed<Of, Key extends string> =
  Of extends Record<Key, readonly (infer Name extends string)[]> ? Name : never;
// Without a value, or with `false`, the page does not say it.
export type Values<Name extends PageCall> = Record<
  Listed<Calls[Name], "params">,
  string
> &
  Partial<Record<Listed<Calls[Name], "query">, string | boolean>>;

export const callsPath = "/api/page/";

export function addressOf<Name extends PageCall>(
  name: Name,
  values?: Values<Name>,
) {
  const said = Object.entries<string | boolean | undefined>(
    values ?? {},
  ).flatMap(([key, value]) =>
    value === undefined || value === false
      ? []
      : [[key, value === true ? "1" : value]],
  );
  return (
    callsPath + name + (said.length ? "?" : "") + new URLSearchParams(said)
  );
}
