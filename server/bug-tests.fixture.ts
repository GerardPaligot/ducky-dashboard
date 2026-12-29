import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { comparisonPath } from "../shared/bug-tests.ts";
import { reviewPath } from "../shared/local.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type BugTest,
  type SentComparison,
  type ShownBugTests,
} from "../shared/schema/bug-tests.ts";
import { type SentReview } from "../shared/schema/local.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { found } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openBugTests } from "./storage/bug-tests.ts";
import { openProjects } from "./storage/projects.ts";
import { openResults } from "./storage/results.ts";
import { uuid, world } from "./workflows.fixture.ts";

// The Assistant, whose settings compare.
export const matcher = uuid(41);

export const reviewer = uuid(2);

export const urlOf = (pull: number) =>
  "https://github.com/example/app/pull/" + pull;

// The first comment of the thread about this bug.
export const commentOf = (pull: number, n = 1) => String(pull * 100 + n);

type Finding = SentReview["findings"][number];

// A project where the reviewer found one real bug in each of these pull requests, and
// somebody fixed it.
export async function tested(
  t: TestContext,
  {
    assistant = true,
    pulls = 10,
    tool,
  }: { assistant?: boolean; pulls?: number; tool?: OrchestratorId } = {},
) {
  const w = await world(t, {}, tool);
  const own = <T extends { close(): void }>(store: T) => {
    t.after(() => store.close());
    return store;
  };
  // Other connections to the database of Ducky.
  const projects = own(openProjects(w.dbPath));
  const results = own(openResults(w.dbPath));
  const store = own(openBugTests(w.dbPath));
  const main = memory.id(w.root, "refs/remotes/origin/main");
  if (assistant) {
    const bot: Bot = {
      ...{ id: matcher, sourceId: w.root, name: "Mole", picture: "cat" },
      ...{ kind: "assistant", comments: false, instructions: "Be kind." },
      settings: { ...w.bots[1].settings, account: "codex" },
    };
    await w.post("bots", { type: "save", bots: [bot] });
  }
  const now = () => new Date().toISOString();
  // A finding of this bot at this commit. A bug that was fixed, without another choice.
  function addBug(
    pull: number,
    {
      base = main,
      botId = reviewer,
      commit = memory.commitOn(w.root, main, "Change " + pull),
      id = commentOf(pull),
    }: { base?: string; botId?: string; commit?: string; id?: string } = {},
  ) {
    const launch = crypto.randomUUID();
    projects.reserve(
      {
        ...{ requestId: launch, projectId: w.project.id, profile: "reviewer" },
        ...{ provider: "codex", orchestrator: w.tool, prNumber: pull },
        ...{ revision: commit, botId, status: "started", createdAt: now() },
      },
      launch,
    );
    const url = urlOf(pull);
    results.savePull(
      url,
      { ...{ state: "merged", stamp: "s", at: now() }, base } as never,
      [
        ...results.findings(url),
        { id, at: now(), launch, fate: "fixed" } as never,
      ],
    );
    results.judge(url, [{ id, importance: "bug", problem: id }], now());
    return { commit, launch };
  }
  // The workflow of the task whose review in Ducky this was.
  function addRun(launch: string, local: { commit: string; start: string }) {
    const id = crypto.randomUUID();
    const run: Run = {
      ...{ id, projectId: w.project.id, taskId: "example/app#9", title: "Old" },
      ...{ createdAt: now(), next: {}, local },
      state: { kind: "ready", at: now(), open: 0 },
      dismissed: true,
    };
    w.sql(
      "INSERT INTO workflowRuns VALUES (?,?)",
      ...[id, JSON.stringify(run)],
    );
    w.sql(
      "UPDATE assignments SET record=json_set(record, '$.workflow', ?) WHERE requestId=?",
      ...[id, launch],
    );
  }
  const commits = new Map<number, string>();
  for (let i = 1; i <= pulls; i++) commits.set(100 + i, addBug(100 + i).commit);

  // As the real tools, which list and remove the worktrees that they made.
  for (const tool of w.services.orchestrators) {
    tool.worktrees = async () =>
      w.state.workspaces.flatMap((x) => (x.path === w.root ? [] : [x.path]));
    tool.removeWorktree = async (path) => {
      memory.removeWorktree(w.root, path);
      w.state.workspaces = w.state.workspaces.filter((x) => x.path !== path);
      w.state.agents = w.state.agents.filter((a) => a.path !== path);
    };
  }

  const keyIn = (prompt: string) => /Bearer ([\w-]{43})"/.exec(prompt)![1];
  const b = {
    ...{ w, main, commits, projects, results, store, addBug, addRun },
    async show(botId = reviewer): Promise<ShownBugTests> {
      const { status, body } = await w.get(
        `bug-tests?project=${w.project.id}&bot=${botId}`,
      );
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    // Without an answer, it has to work.
    start: (more: object = {}) =>
      w.post("bug-tests", {
        ...{ type: "start", projectId: w.project.id, botId: reviewer },
        ...{ requestId: crypto.randomUUID(), pulls: 2, ...more },
      }),
    // The reviewer with other instructions.
    change: (instructions = "Look at the dates.") => ({
      ...{ settings: w.bots[1].settings, instructions },
    }),
    async begin(more: object = {}) {
      const { status, body } = await b.start(more);
      assert.equal(status, 200, JSON.stringify(body));
      return b.test();
    },
    test: (): BugTest => store.of(w.project.id)[0],
    jobs: () => b.test().cases.flatMap((c) => [...c.reviews, c.comparison]),
    // The next check, a minute later.
    async next() {
      w.pass(1);
      await w.observe();
    },
    launches: () =>
      w.state.started.filter((s) => b.jobs().some((j) => j.id === s.requestId)),
    last: () => b.launches().at(-1)!,
    key: (id = b.last().requestId) =>
      keyIn(w.state.started.find((s) => s.requestId === id)!.prompt),
    async ask(path: string, bearer: string, body?: unknown) {
      const response = await fetch(w.page().origin + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: "Bearer " + bearer,
          ...(body !== undefined && { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    review: (findings: Finding[] = [], id?: string) =>
      b.ask(reviewPath, b.key(id), { findings }),
    compare: (sent: SentComparison, id?: string) =>
      b.ask(comparisonPath, b.key(id), sent),
    // Every agent answers and ends, until the test is over. The first version finds each
    // bug and something else, and a second one finds only the bug.
    async finish() {
      for (let i = 0; i < 100 && b.test().state.kind === "running"; i++) {
        const before = b.launches().length;
        await b.next();
        if (b.launches().length === before) continue;
        const { requestId } = b.last();
        const one = b
          .test()
          .cases.find((c) =>
            [...c.reviews, c.comparison].some((j) => j.id === requestId),
          )!;
        const place = one.reviews.findIndex((r) => r.id === requestId);
        const answer =
          place < 0
            ? await b.compare(b.rowsOf(one.pull))
            : await b.review([
                found("The list is empty."),
                ...(place ? [] : [found("The name is wrong.")]),
              ]);
        assert.equal(answer.status, 200, JSON.stringify(answer.body));
        w.end(w.agent(requestId));
      }
      assert.equal(b.test().state.kind, "done", JSON.stringify(b.test()));
      return b.test();
    },
    // Those with the first text are about the bug, and the others about nothing known.
    rowsOf(pull: number): SentComparison {
      const all = b
        .test()
        .cases.find((c) => c.pull === pull)!
        .reviews.flatMap((r) => r.found ?? []);
      const of = (isBug: boolean) =>
        all
          .filter((f) => (f.text === "The list is empty.") === isBug)
          .map((f) => f.label);
      return {
        rows: [
          ...(of(true).length ? [{ findings: of(true), bug: "B1" }] : []),
          ...(of(false).length ? [{ findings: of(false) }] : []),
        ],
      };
    },
  };
  return b;
}

export type Tested = Awaited<ReturnType<typeof tested>>;

// A test whose first pull request waits for its comparison.
export async function comparing(t: TestContext) {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  await b.review([found("The list is empty."), found("The name is wrong.")]);
  b.w.end(b.w.agent(b.last().requestId));
  await b.next();
  const path = `/api/bug-tests?project=${b.w.project.id}&bot=${reviewer}`;
  return { b, path };
}

export const errorOf = ({ body }: { body: { error?: string } }) =>
  body.error ?? "";
