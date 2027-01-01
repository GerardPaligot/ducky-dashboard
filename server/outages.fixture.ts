// For `outages.test.ts`: four scenes, with the agents that propose something for a project,
// and what the services answer.
import { ownWorld, reader } from "./own-bots.fixture.ts";
import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { questionOf } from "../services/github/github.fixture.ts";
import { compassAgentPath } from "../shared/compass.ts";
import { gardenPath } from "../shared/garden.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { hub } from "../services/github/hub.fixture.ts";
import { garden, goalsText, many, principlesText } from "./compass.fixture.ts";
import { checking, keyOf } from "./final.fixture.ts";
import { cleanup, gardener } from "./garden.fixture.ts";
import { type Read } from "./sources/run.ts";
import { openTaskCommands } from "./storage/task-commands.ts";
import {
  thread,
  uuid,
  world as workflows,
  type World as Work,
} from "./workflows.fixture.ts";

// What each route is asked. The key is the one of an agent, or the cookie of a device.
type Asked = [route: string, path: string, headers?: Record<string, string>];

export type Scene = {
  w: Pick<Work, "dbPath" | "services" | "state">;
  asked: Asked[];
};

export const bearer = (key: string) => ({ authorization: "Bearer " + key });

export const everything: Asked = ["/api/snapshot", "/api/snapshot"];

// The name of a command, such as "gh Pulls" or "asana-agent tasks list".
export const commandName = (command: string, args: string[]) =>
  [
    command.split("/").at(-1),
    ...[questionOf(args) ?? args.slice(0, 2)].flat(),
  ].join(" ");

const corrections = "/api/lessons/corrections";
const followed = "/api/lessons/rules";

// An agent learns from the reviews.
export async function inLesson(t: TestContext): Promise<Scene> {
  const w = await workflows(t);
  const mergedAt = new Date().toISOString();
  w.services.readMergedTimes = async () =>
    [200, 201, 202].map((number) => ({ number, mergedAt }));
  w.services.readFindings = async () => ({
    head: "",
    threads: [thread(1, { at: mergedAt, resolved: true, fix: "a".repeat(7) })],
  });
  const teacher: Bot = {
    ...{ ...w.bots[0], id: uuid(40), name: "Mole", kind: "assistant" },
  };
  for (const [path, body] of [
    ["bots", { type: "save", bots: [teacher] }],
    ["lessons", { type: "learn", projectId: w.project.id }],
  ] as const) {
    const answer = await w.post(path, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  const [, key] = /Bearer ([\w-]{43})"/.exec(w.state.started.at(-1)!.prompt)!;
  return {
    w,
    asked: [
      ["/api/lesson", "/api/lesson", bearer(key)],
      [corrections, `${corrections}?project=${w.project.id}`],
      [followed, `${followed}?project=${w.project.id}`],
      everything,
    ],
  };
}

// An agent reads what the owner decided, to propose principles.
export async function inCompass(t: TestContext): Promise<Scene> {
  const g = await garden(t);
  g.files({
    "docs/principles.md": principlesText,
    "docs/goals.md": goalsText,
  });
  g.decided(many(6));
  const { status, body } = await g.propose();
  assert.equal(status, 200, JSON.stringify(body));
  const key = bearer(keyOf(g.compassAgents()[0].prompt));
  return {
    w: g,
    asked: [
      ["/api/compass", "/api/compass?project=" + g.projectId],
      [compassAgentPath, compassAgentPath, key],
      everything,
    ],
  };
}

// The Gardener looks at a project again, and somebody works there.
export async function inGarden(t: TestContext): Promise<Scene> {
  const g = await gardener(t);
  const [{ id }] = await g.found([cleanup("Water once")]);
  await g.sendGarden({ type: "refuse", id, refused: true });
  g.state.openPulls = [
    {
      ...{ number: 9, title: "Change", branch: "sun", baseRefName: "main" },
      url: "https://github.com/example/app/pull/9",
      ...{ isCrossRepository: false, review: "unknown", draft: false },
    },
  ];
  g.services.readChangedFiles = async () => [
    { path: "src/sun.ts", status: "changed", lines: 1 },
  ];
  g.merge(1);
  const { status, body } = await g.look();
  assert.equal(status, 200, JSON.stringify(body));
  const key = bearer(keyOf(g.gardeners().at(-1)!.prompt));
  return {
    w: g,
    asked: [
      ["/api/garden", "/api/garden?project=" + g.projectId],
      [gardenPath, gardenPath, key],
      ["/api/tools", "/api/tools?orchestrator=paseo"],
      everything,
    ],
  };
}

// A bot of the owner started once, and the Chief of Staff answers a try.
export async function withOwnJobs(t: TestContext): Promise<Scene> {
  const o = await ownWorld(t);
  o.newTask();
  await o.look();
  const { body } = await o.own({
    ...{ type: "try", projectId: o.w.project.id, name: "Mine" },
    ...{ when: "A new task comes in.", on: "task", writes: false },
  });
  assert.ok(body.id, JSON.stringify(body));
  return {
    w: o.w,
    asked: [
      ["/api/own-bots", "/api/own-bots?bot=" + reader],
      [
        "/api/own-bots/skills",
        "/api/own-bots/skills?project=" + o.w.project.id,
      ],
      ["/api/own-bots/try", "/api/own-bots/try?id=" + body.id],
    ],
  };
}

type Commented = { pullRequest: { reviewThreads: { nodes: object[] } } };

// What Asana and GitHub answer about a task at work.
export function outside({ state }: Pick<Work, "state">): Read {
  const github = hub();
  github.add("example/app", 3, 6);
  const stranger = { login: "visitor" };
  Object.assign(github.repository("example/app").issues[5], {
    ...{ author: stranger, authorAssociation: "NONE" },
  });
  if (state.pull) {
    const { branch, headRefOid, number, url } = state.pull;
    github.open("example/app", branch, headRefOid!);
    const [pull] = github.repository("example/app").pulls;
    Object.assign(pull, { number, url, body: "Closes #1" });
  }
  const workspace = { gid: "1", name: "example" };
  const project = { gid: "70", name: "Tasks" };
  const task = {
    ...{ gid: "42", name: "Task", assignee: { gid: "9" } },
    permalink_url: "https://app.asana.com/0/70/42",
    projects: [project],
  };
  const at = new Date().toISOString();
  return async (command, args, heard) => {
    if (questionOf(args) === "Merged") {
      const file = { path: "a.ts", changeType: "ADDED" };
      const files = { nodes: [{ ...file, additions: 1, deletions: 0 }] };
      const nodes = [{ number: 3, mergedAt: at, changedFiles: 1, files }];
      return { data: { repository: { pullRequests: { nodes } } } };
    }
    if (questionOf(args) === "Ended") {
      const times = { createdAt: at, mergedAt: at, closedAt: at };
      const nodes = [{ number: 3, ...times, mergedBy: { login: "me" } }];
      const repository = { pullRequests: { nodes } };
      return { data: { viewer: { login: "me" }, repository } };
    }
    if (command === "gh") {
      const answer = await github.run(command, args, heard);
      if (questionOf(args) === "Findings") {
        const { data } = answer as { data: { repository: Commented } };
        const comment = { fullDatabaseId: 1, createdAt: at, body: "Look. 🤖" };
        const nodes = [{ ...comment, viewerDidAuthor: true }];
        data.repository.pullRequest.reviewThreads.nodes = [
          { isResolved: false, comments: { totalCount: 1, nodes } },
        ];
      }
      return answer;
    }
    const [what, how] = args;
    if (what === "workspaces") return { data: [workspace] };
    if (what === "users") return { data: { gid: "9" } };
    if (what === "typeahead") return { data: [project] };
    const one = what === "projects" ? project : task;
    return { data: how === "get" ? { ...one, workspace } : [one] };
  };
}

// The answers about the work, which only read what the two pages before them kept.
export async function inWork(t: TestContext): Promise<Scene> {
  const w = await checking(t);
  w.services.shared = true;
  const about = "?project=" + w.project.id;
  const task = encodeURIComponent(w.request.taskId!);
  // A list of the owner, whose commands only the page here reads.
  const lists = openTaskCommands(w.dbPath);
  const { id } = lists.save({
    ...{ name: "List", list: "list", writers: "me", confirmed: true },
  })!;
  lists.close();
  return {
    w,
    asked: [
      everything,
      ["/api/projects/:id", "/api/projects/" + w.project.id],
      ["/api/needs", "/api/needs"],
      ["/api/needs", "/api/needs" + about],
      ["/api/work", "/api/work"],
      ["/api/work/:task", "/api/work/" + task],
      ["/api/task-commands", "/api/task-commands?id=" + id],
    ],
  };
}

// Where an answer gives a reason.
export const says = /^(errors?|note|notRead|partial|problem|reason|why)$/;
