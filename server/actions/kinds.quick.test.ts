import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { type z } from "zod";
import { commands } from "../../command/commands.ts";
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

// For each address that does several things: the action that does each one, or why no command
// does it. A new kind needs a line here, and an action if the owner can choose it.
const none = (why: string) => ({ why });

const onlyInTool = none("It only shows a window on the Mac.");

type Line = string | { why: string };

const kinds: [path: string, schema: z.ZodType, lines: Record<string, Line>][] =
  [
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
        ...{ send: "message", open: onlyInTool },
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
        start: none(
          "Only the Overview starts an agent that belongs to no task.",
        ),
        ...{ stop: "stop", open: onlyInTool },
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

test("Each thing that an address does has an action, or a reason to have none", () => {
  for (const [path, schema, lines] of kinds) {
    assert.deepEqual(Object.keys(lines).sort(), kindsIn(schema).sort(), path);
    for (const [kind, line] of Object.entries(lines))
      if (typeof line === "string") {
        const found = actions.find((a) => a.name === line);
        assert.ok([found?.path].flat().includes(path), `${path} ${kind}`);
      }
  }
});

// The page reads these, and a command says the same from another address.
const sameIn = {
  ...{ "/api/bug-tests": "learned", "/api/compass": "learned" },
  ...{ "/api/garden": "learned", "/api/lessons/rules": "learned" },
  ...{ "/api/lessons/team": "learned", "/api/computers": "computer" },
  ...{ "/api/devices": "device", "/api/stand-ins": "account" },
  ...{ "/api/task-commands": "list", "/api/update": "update" },
  ...{ "/api/task-places": "settings", "/api/relay": "settings" },
  ...{ "/api/folder": "project", "/api/stacks": "set" },
  ...{ "/api/designs/:id": "approve", "/api/merge": "merge" },
  ...{ "/api/roadmaps/:id/prompts": "approve", "/api/worktrees": "do" },
  "/api/projects/:id/worktrees": "clean",
};

// No command reads these. This list only gets shorter, see #321.
const unread = [
  ...["/api/answer", "/api/changes", "/api/completions"],
  ...["/api/costs/project", "/api/costs/task", "/api/folder/commenter"],
  ...["/api/folders", "/api/harness/check", "/api/harness/plugins"],
  ...["/api/history", "/api/lessons/corrections", "/api/outside"],
  ...["/api/own-bots", "/api/own-bots/skills", "/api/own-bots/try"],
  ...["/api/projects/:id/merged"],
  ...["/api/quotas", "/api/refusals", "/api/results"],
  ...["/api/results/suspects", "/api/screenshots/:id", "/api/setups"],
  ...["/api/task-lists", "/api/workflows/:id/findings"],
  ...["/api/worktrees/check", "/api/worktrees/run", "/api/worktrees/sizes"],
];

test("Each thing that the page reads is in a command, or in the list of those that are not", () => {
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
  // An address with a part in it ends there in the text of the command.
  const isAsked = (path: string) =>
    sources.some((text) =>
      [path, path.replace(/:\w+$/, "${")].some((start) =>
        ['"', "`", "?"].some((end) =>
          text.includes(start.endsWith("${") ? start : start + end),
        ),
      ),
    );
  const known = [...Object.keys(sameIn), ...unread];
  assert.deepEqual(
    pages.filter((path) => !isAsked(path) && !known.includes(path)),
    [],
  );
  assert.deepEqual(
    known.filter((path) => !pages.includes(path) || isAsked(path)),
    [],
  );
  for (const name of Object.values(sameIn))
    assert.ok(
      commands.some((c) => c.name === name),
      name,
    );
});
