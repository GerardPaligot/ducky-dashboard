// Where each call of the page goes in the service, and the command that does the same. A new
// call needs both, or a reason to be only for the page.
import {
  callsPath,
  pageCalls,
  type Call,
  type PageCall,
} from "../../shared/page-calls.ts";
import { type Find } from "./serve.ts";

type Address = { path: string } & ({ command: string } | { why: string });

export const addresses: Record<PageCall, Address> = {
  overview: { path: "/api/snapshot", command: "status" },
  known: { path: "/api/known", command: "tasks" },
  history: { path: "/api/history", command: "show history" },
  project: { path: "/api/projects/:id", command: "tasks" },
  task: { path: "/api/projects/:id/tasks/:task", command: "task" },
  pulls: { path: "/api/projects/:id/pulls", command: "tasks" },
  update: { path: "/api/update", command: "update" },
  "install-update": { path: "/api/update", command: "update" },
  "change-repository": { path: "/api/update/repository", command: "update" },
  pair: { path: "/api/pair", command: "device" },
  devices: { path: "/api/devices", command: "device" },
  "pairing-key": { path: "/api/devices/key", command: "device" },
  "remove-device": { path: "/api/devices/remove", command: "device" },
  notifications: { path: "/api/notifications", command: "device" },
  "change-notifications": { path: "/api/notifications", command: "device" },
  outside: {
    path: "/api/outside",
    why: "Only a click confirms a text from outside.",
  },
  "confirm-outside": {
    path: "/api/outside",
    why: "Only a click confirms a text from outside.",
  },
  screenshot: { path: "/api/screenshots/:id", command: "show image" },
  models: { path: "/api/models", command: "start" },
  changes: { path: "/api/changes", command: "show changes" },
  setups: { path: "/api/setups", why: "It fills the form of a new bot." },
  answer: { path: "/api/answer", command: "show answer" },
  author: { path: "/api/projects/:id/author", command: "start" },
  worktree: { path: "/api/projects/:id/worktree", command: "start" },
  launch: { path: "/api/launch", command: "start" },
  act: { path: "/api/action", command: "run" },
  chat: { path: "/api/chats", command: "plan" },
  prompts: { path: "/api/prompts", command: "start" },
  publish: { path: "/api/publish", command: "message" },
  "save-text": { path: "/api/written", command: "start" },
  "finish-text": { path: "/api/written/done", command: "do written-done" },
  "merge-offer": { path: "/api/merge", command: "merge" },
  merge: { path: "/api/merge", command: "merge" },
  findings: { path: "/api/workflows/:id/findings", command: "show findings" },
  "change-workflow": { path: "/api/workflows", command: "set" },
  "open-folder": { path: "/api/workflows/folder", command: "do folder" },
  design: { path: "/api/designs/:id", command: "approve" },
  "change-design": { path: "/api/designs", command: "approve" },
  "change-plan": { path: "/api/plans", command: "start" },
  "change-split": { path: "/api/splits", command: "start" },
  "can-stack": { path: "/api/stacks", command: "set" },
  "roadmap-prompts": { path: "/api/roadmaps/:id/prompts", command: "approve" },
  "change-roadmap": { path: "/api/roadmaps", command: "approve" },
  result: { path: "/api/completions", command: "show result" },
  "change-result": { path: "/api/completions", command: "complete" },
  talk: { path: "/api/talks", command: "message" },
  "end-task": { path: "/api/task-ends", command: "complete" },
  star: { path: "/api/stars", command: "do star" },
  refusals: { path: "/api/refusals", command: "show refusals" },
  "seen-refusal": { path: "/api/refusals/seen", command: "do seen" },
  finish: { path: "/api/finished", command: "do finished" },
  "hide-quiet": { path: "/api/quiet", command: "do quiet" },
  "show-again": { path: "/api/show-again", command: "do show-again" },
  merged: { path: "/api/projects/:id/merged", command: "show merged" },
  "add-project": { path: "/api/projects", command: "project" },
  "pause-project": { path: "/api/projects/pause", command: "pause" },
  "remove-project": { path: "/api/projects/remove", command: "project" },
  "change-services": { path: "/api/projects/services", command: "set" },
  folder: { path: "/api/folder", command: "project" },
  "folder-commenter": {
    path: "/api/folder/commenter",
    why: "It fills the form of a new project.",
  },
  folders: {
    path: "/api/folders",
    why: "It fills the list of folders in that form.",
  },
  commenter: { path: "/api/projects/:id/commenter", command: "start" },
  "task-lists": { path: "/api/task-lists", command: "show lists" },
  "task-places": { path: "/api/task-places", command: "settings" },
  "choose-place": { path: "/api/task-places", command: "set" },
  "task-commands": { path: "/api/task-commands", command: "list" },
  "save-commands": { path: "/api/task-commands", command: "list" },
  "try-commands": { path: "/api/task-commands/try", command: "list" },
  worktrees: { path: "/api/projects/:id/worktrees", command: "clean" },
  "worktree-check": { path: "/api/worktrees/check", command: "show worktrees" },
  "worktree-sizes": { path: "/api/worktrees/sizes", command: "show worktrees" },
  "worktree-run": { path: "/api/worktrees/run", command: "show worktrees" },
  "keep-worktree": { path: "/api/worktrees/keep", command: "do keep" },
  "remove-worktrees": { path: "/api/worktrees/remove", command: "clean" },
  "dismiss-removal": {
    path: "/api/worktrees/dismiss",
    command: "do dismiss-worktree",
  },
  "rerun-checks": { path: "/api/health/rerun", command: "do rerun" },
  "change-bots": { path: "/api/bots", command: "bot" },
  "change-team": { path: "/api/team", command: "team" },
  "change-limit": { path: "/api/limits", command: "set" },
  plugins: { path: "/api/harness/plugins", why: "It fills the same form." },
  "plugin-check": {
    path: "/api/harness/check",
    why: "It fills the form of the harness.",
  },
  "change-harness": { path: "/api/harness", command: "set" },
  accounts: { path: "/api/accounts", command: "account" },
  "choose-account": { path: "/api/accounts", command: "account" },
  "stand-ins": { path: "/api/stand-ins", command: "account" },
  "choose-stand-in": { path: "/api/stand-ins", command: "account" },
  computers: { path: "/api/computers", command: "computer" },
  "change-computer": { path: "/api/computers", command: "computer" },
  "check-computer": { path: "/api/computers/check", command: "computer" },
  clone: { path: "/api/computers/clone", command: "project" },
  "choose-computer": { path: "/api/computers/runs-on", command: "set" },
  relay: { path: "/api/relay", command: "settings" },
  "use-relay": { path: "/api/relay", command: "set" },
  "remove-from-relay": { path: "/api/relay/remove", command: "computer" },
  tools: { path: "/api/tools", command: "start" },
  "check-tool": { path: "/api/tools", command: "computer" },
  "own-bot": { path: "/api/own-bots", command: "show own" },
  skills: { path: "/api/own-bots/skills", command: "show skills" },
  trial: { path: "/api/own-bots/try", command: "show trial" },
  "change-own-bot": { path: "/api/own-bots", command: "do own-start" },
  corrections: {
    path: "/api/lessons/corrections",
    command: "show corrections",
  },
  "learned-rules": { path: "/api/lessons/rules", command: "learned" },
  "change-lesson": { path: "/api/lessons", command: "approve" },
  "team-lessons": { path: "/api/lessons/team", command: "learned" },
  "change-team-lesson": { path: "/api/lessons/team", command: "approve" },
  principles: { path: "/api/compass", command: "learned" },
  "change-principles": { path: "/api/compass", command: "do compass-decide" },
  "open-work": { path: "/api/garden", command: "learned" },
  "change-garden": { path: "/api/garden", command: "do garden-change" },
  "correct-goal": { path: "/api/goals", command: "do goal" },
  "bug-tests": { path: "/api/bug-tests", command: "learned" },
  "change-bug-test": { path: "/api/bug-tests", command: "bot" },
  results: { path: "/api/results", command: "show results" },
  suspects: { path: "/api/results/suspects", command: "show suspects" },
  "judge-result": { path: "/api/results", command: "do result" },
  "task-costs": { path: "/api/costs/task", command: "show costs" },
  "project-costs": { path: "/api/costs/project", command: "show costs" },
  quotas: { path: "/api/quotas", command: "start" },
  events: { path: "/api/events", command: "show events" },
};

const isCall = (name: string): name is PageCall =>
  Object.hasOwn(pageCalls, name);

export const findCall: Find = ({ method, url: { pathname, searchParams } }) => {
  if (!pathname.startsWith(callsPath)) return;
  const name = pathname.slice(callsPath.length);
  if (!isCall(name)) return;
  const { params = [], query = [], ...call }: Call = pageCalls[name];
  const given = [...searchParams.keys()];
  if (
    call.method !== method ||
    given.some((key) => ![...params, ...query].includes(key)) ||
    // One of these would lead to another address.
    params.some((key) => /^\.{0,2}$/.test(searchParams.get(key) ?? ""))
  )
    return;
  const path = params.reduce(
    (path, key) =>
      path.replace(":" + key, () => encodeURIComponent(searchParams.get(key)!)),
    addresses[name].path,
  );
  const rest = new URLSearchParams(
    [...searchParams].filter(([key]) => query.includes(key)),
  );
  return {
    path: path + (rest.size ? "?" + rest : ""),
    isPairing: name === "pair",
    // An older page learns there that it has to load itself again.
    isForAnyPage: name === "update",
  };
};
