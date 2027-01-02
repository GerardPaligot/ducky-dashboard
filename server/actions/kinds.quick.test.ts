import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { type z } from "zod";
import { addresses } from "../../command/dashboard/addresses.ts";
import { botRequest } from "../../shared/schema/bots.ts";
import { bugTestRequest } from "../../shared/schema/bug-tests.ts";
import { chatRequest } from "../../shared/schema/chats.ts";
import { compassRequest } from "../../shared/schema/compass.ts";
import { completionRequest } from "../../shared/schema/completions.ts";
import { designRequest } from "../../shared/schema/designs.ts";
import { gardenRequest } from "../../shared/schema/garden.ts";
import { lessonRequest } from "../../shared/schema/lessons.ts";
import { limitRequest } from "../../shared/schema/limits.ts";
import { ownBotsRequest } from "../../shared/schema/own-bots.ts";
import { planRequest } from "../../shared/schema/plans.ts";
import { resultsRequest } from "../../shared/schema/results.ts";
import { roadmapRequest } from "../../shared/schema/roadmaps.ts";
import { type PageCall, pageCalls } from "../../shared/page-calls.ts";
import { action } from "../../shared/schema/runs.ts";
import { splitRequest } from "../../shared/schema/splits.ts";
import { taskEndRequest } from "../../shared/schema/task-ends.ts";
import { teamLessonRequest } from "../../shared/schema/team-lessons.ts";
import { teamRequest } from "../../shared/schema/team.ts";
import { workflowRequest } from "../../shared/schema/workflows.ts";
import { type Context } from "../context.ts";
import { type Route } from "../route.ts";
import * as features from "../routes/index.ts";
import { actions } from "./index.ts";

// For each address that does several things: the action that does each one. A new kind needs a
// line here, and an action.
const kinds: [
  path: string,
  schema: z.ZodType,
  lines: Record<string, string>,
][] = [
  [
    "/api/workflows",
    workflowRequest,
    {
      ...{ save: "set", place: "set", rule: "bot-change", merging: "set" },
      ...{ answering: "set", approving: "set", guard: "set" },
      ...{ stacking: "set", refining: "set", stop: "stop" },
      ...{ dismiss: "work-dismiss", resume: "resume", done: "work-done" },
      ...{ review: "review", reply: "answer", answer: "answer" },
      ...{ nothingLeft: "nothing-left", tried: "tried", recheck: "check" },
      ...{ resend: "retry", improve: "improve", anyway: "anyway" },
      replaced: "secret-replaced",
    },
  ],
  [
    "/api/team",
    teamRequest,
    {
      ...{ create: "team-add", rename: "team-rename", all: "bot-change" },
      ...{ remove: "team-remove", here: "bot-change", set: "team-own" },
      ...{ follow: "team-follow", more: "team-more", stop: "team-leave" },
      update: "team-update",
    },
  ],
  [
    "/api/bots",
    botRequest,
    {
      ...{ save: "bot-add", delete: "bot-delete", rename: "bot-rename" },
      ...{ keep: "bot-keep", keepNames: "bot-keep-names" },
    },
  ],
  [
    "/api/limits",
    limitRequest,
    {
      ...{ mac: "set", computer: "set", account: "set", project: "set" },
      reviewers: "set",
    },
  ],
  [
    "/api/bug-tests",
    bugTestRequest,
    {
      ...{ start: "bug-test-start", stop: "bug-test-stop" },
      ...{ drop: "bug-test-drop", mark: "bug-test-mark" },
      bug: "bug-test-bug",
    },
  ],
  [
    "/api/chats",
    chatRequest,
    {
      ...{ start: "plan", ask: "chat-ask", link: "chat-link" },
      ...{ unlink: "chat-unlink", name: "chat-name" },
    },
  ],
  [
    "/api/compass",
    compassRequest,
    {
      ...{ propose: "compass-propose", decide: "compass-decide" },
      ...{ order: "compass-order", answer: "compass-answer" },
      ...{ paths: "compass-paths", test: "compass-test" },
      ...{ judge: "compass-judge", close: "compass-close" },
      reopen: "compass-reopen",
    },
  ],
  [
    "/api/completions",
    completionRequest,
    {
      ...{ complete: "complete", send: "completion-send" },
      ...{ stop: "completion-stop", resume: "completion-resume" },
      leave: "completion-leave",
    },
  ],
  [
    "/api/designs",
    designRequest,
    {
      ...{ start: "start", approve: "approve", skip: "design-skip" },
      ...{ change: "refuse", stop: "stop", challenge: "design-challenge" },
      ...{ send: "message", open: "show-design" },
    },
  ],
  [
    "/api/garden",
    gardenRequest,
    {
      ...{ look: "garden-look", starts: "garden-starts" },
      ...{ change: "garden-change", refuse: "garden-refuse" },
      ...{ close: "garden-close", reopen: "garden-reopen" },
      leave: "garden-leave",
    },
  ],
  [
    "/api/lessons",
    lessonRequest,
    {
      ...{ learn: "learn", weekly: "weekly", decide: "approve" },
      ...{ close: "lesson-close", reopen: "lesson-reopen" },
      never: "lesson-never",
    },
  ],
  [
    "/api/lessons/team",
    teamLessonRequest,
    { accept: "approve", refuse: "refuse" },
  ],
  [
    "/api/own-bots",
    ownBotsRequest,
    {
      ...{ pause: "own-pause", start: "own-start", allow: "own-allow" },
      ...{ refuse: "own-refuse", try: "own-try" },
    },
  ],
  [
    "/api/plans",
    planRequest,
    {
      ...{ create: "start", start: "plan-start", wait: "plan-wait" },
      ...{ cancel: "plan-cancel", pause: "pause" },
    },
  ],
  [
    "/api/results",
    resultsRequest,
    {
      ...{ judge: "result", group: "result", cause: "result" },
      "cause-work": "result",
    },
  ],
  [
    "/api/roadmaps",
    roadmapRequest,
    {
      ...{ edit: "roadmap-edit", approve: "approve", refuse: "refuse" },
      ...{ stop: "roadmap-stop", retry: "roadmap-retry" },
      ...{ leave: "roadmap-leave", without: "roadmap-without" },
      ...{ rename: "roadmap-rename", dismiss: "roadmap-dismiss" },
    },
  ],
  [
    "/api/splits",
    splitRequest,
    {
      ...{ start: "start", answer: "answer", goal: "split-goal" },
      ...{ edit: "split-edit", merge: "split-merge", again: "refuse" },
      ...{ remove: "split-remove", move: "split-move", approve: "approve" },
      ...{ whole: "split-whole", stop: "stop", goOn: "split-go-on" },
      ...{ retry: "retry", leave: "split-leave" },
    },
  ],
  [
    "/api/task-ends",
    taskEndRequest,
    { try: "end-try", closed: "end-closed", mark: "complete" },
  ],
  [
    "/api/action",
    action,
    {
      ...{ start: "run", stop: "stop", open: "show-agent" },
    },
  ],
];

// The values of the field that tells the kinds apart.
function kindsIn(schema: z.ZodType): string[] {
  const { discriminator, options } = (
    schema as unknown as {
      def: { discriminator: string; options: z.ZodObject[] };
    }
  ).def;
  return options.flatMap((option) => {
    const field = option.shape[discriminator] as unknown as {
      options?: string[];
      values: Set<string>;
    };
    return field.options ?? [...field.values];
  });
}

test("Each thing that an address does has an action", () => {
  for (const [path, schema, lines] of kinds) {
    assert.deepEqual(Object.keys(lines).sort(), kindsIn(schema).sort(), path);
    for (const [kind, name] of Object.entries(lines)) {
      const found = actions.find((a) => a.name === name);
      assert.ok([found?.path].flat().includes(path), `${path} ${kind}`);
    }
  }
});

// What the page reads with a name of its own, by the command that gives the same. What `show`
// gives is in `show.quick.test.ts`. Look at the command before you add a line.
const gives: Record<string, string[]> = {
  ...{ status: ["overview"], tasks: ["known", "project", "pulls"] },
  ...{ task: ["task"], update: ["update"] },
  ...{ device: ["devices", "notifications"] },
  ...{ merge: ["merge-offer"], approve: ["design", "roadmap-prompts"] },
  ...{ set: ["can-stack"], project: ["folder"], list: ["task-commands"] },
  ...{ settings: ["task-places", "relay"], clean: ["worktrees"] },
  ...{ account: ["accounts", "stand-ins"], computer: ["computers"] },
  start: [...["models", "author", "worktree", "commenter", "tools", "quotas"]],
  learned: [
    ...["learned-rules", "team-lessons", "principles", "open-work"],
    "bug-tests",
  ],
};

// Nothing asks it. Tests read the worktrees there, without the sizes.
const onlyInTests = "/api/worktrees";

test("Each thing that the page reads is in a command, or has a reason to be only for the page", () => {
  const nothing: unknown = new Proxy(() => nothing, {
    get: (_, name) => (name === Symbol.toPrimitive ? () => "" : nothing),
  });
  const pages = Object.values(features)
    .flatMap((open): Route[] => open(nothing as Context))
    .filter(({ access, method }) => {
      const { only } = access ?? {};
      return method === "GET" && (only === undefined || only === "mac");
    })
    .map((r) => r.path);
  const folder = new URL("../../command/", import.meta.url);
  const sources = [
    ...readdirSync(folder)
      .filter((name) => /^[a-z-]+\.ts$/.test(name))
      .map((name) => new URL(name, folder)),
    new URL("../start-facts.ts", import.meta.url),
  ].map((file) => readFileSync(file, "utf8"));
  // Each part of an address that changes is a value in the text of the command.
  const isAsked = (path: string) => {
    const parts = path.split(/:\w+/);
    const asks = new RegExp(parts.join("(?:\\$\\{[^}]*\\}+|:\\w+)") + '["`?]');
    return sources.some((text) => asks.test(text));
  };
  const reads = Object.values(addresses).filter((a) => pages.includes(a.path));
  const named = [...reads.map((a) => a.path), onlyInTests];
  assert.deepEqual(
    pages.filter((path) => !isAsked(path) && !named.includes(path)),
    [],
  );
  const inOthers = Object.entries(addresses).flatMap(([call, address]) =>
    "command" in address &&
    pageCalls[call as PageCall].method === "GET" &&
    !address.command.startsWith("show ")
      ? [`${address.command}: ${call}`]
      : [],
  );
  assert.deepEqual(
    inOthers.sort(),
    Object.entries(gives)
      .flatMap(([command, calls]) => calls.map((c) => `${command}: ${c}`))
      .sort(),
  );
  // A reason is over as soon as a command reads it.
  assert.deepEqual(
    reads.filter((a) => "why" in a && isAsked(a.path)),
    [],
  );
});
