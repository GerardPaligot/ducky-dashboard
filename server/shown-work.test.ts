import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { settledAfter } from "../shared/launches.ts";
import { createShownWork, proofEvery, type Read } from "./shown-work.ts";

type Kind = "code" | "open" | "review" | "fix" | "conflicts" | "final";

const start = Date.parse("2026-01-01T12:00:00Z");

// One turn that ended well, and what Git and the code service show of it.
function ended(t: TestContext, kind: Kind) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
  const record = {
    ...{ requestId: "launch", agentId: "agent", revision: "base" },
    createdAt: new Date(start - 600_000).toISOString(),
    findings: [{ id: "thread", comments: 1 }],
  };
  const state = {
    updatedAt: new Date(start).toISOString(),
    // The worktree.
    head: "base",
    dirty: false,
    beyond: false,
    // The code service.
    pull: undefined as
      | { state: "OPEN"; number: 7; headRefOid: string; conflicts?: boolean }
      | undefined,
    threads: [] as {
      id: string;
      comments: number;
      resolved?: boolean;
      launch?: string;
      number?: number;
    }[],
    report: undefined as
      { commit?: string; said?: { number: number }[] } | undefined,
    level: "normal",
    reads: { pull: 0, findings: 0 },
    saved: undefined as string | undefined,
    asked: 0,
    // The messages that were sent.
    sent: [] as string[],
  };
  const findings = async () => {
    state.reads.findings++;
    return { threads: state.threads, texts: [] };
  };
  const shown = createShownWork(
    {
      git: {
        uncommitted: async () => state.dirty,
        worktrees: async () => new Map([["/tree", { head: state.head }]]),
        defaultBranch: async () => "main",
        beyondRef: async () => state.beyond,
      },
      readFindings: findings,
      async readOpenPR() {
        state.reads.pull++;
        return state.pull;
      },
      readOutcomes: () =>
        new Map([["branch", Promise.resolve(state.pull ? [state.pull] : [])]]),
      limits: { level: () => state.level, held: () => false },
    } as never,
    {
      local: {
        reports: () =>
          state.report ? [{ id: "launch", ...state.report }] : [],
      },
      projects: {
        publication: (id: string) =>
          state.sent.includes(id) ? { requestId: id } : undefined,
        assignment: () => record,
        confirm: (saved: { shown: string }) => (state.saved = saved.shown),
      },
    } as never,
  );
  t.after(() => shown.close());
  shown.use(() => state.asked++);

  const done = { kind: "done" as const };
  const none = { kind: "none" as const };
  // What the check of the work does at the end of its facts.
  const check = async () => {
    const facts = {
      turns: {
        ...{ code: none, open: none, fix: none, conflicts: none, final: none },
        ...(kind !== "review" && { [kind]: { ...done } }),
      },
      reviews:
        kind === "review" ? [{ requestId: "launch", turn: { ...done } }] : [],
      // As the facts of a check have it.
      pull: state.pull && { ...state.pull, head: state.pull.headRefOid },
      branch: "branch",
    };
    const read: Read = {
      records: { [kind]: record },
      reviewers: new Map([["launch", record as never]]),
      final: record as never,
    };
    const run = {
      ...{ id: "run", next: { open: { requestId: "open" } } },
      ...(kind === "final" && {
        checks: [{ events: [{ kind: "sent", at: state.updatedAt }] }],
      }),
    };
    await shown.seek(
      run as never,
      facts as never,
      {
        agents: [
          {
            ...{ id: "agent", updatedAt: state.updatedAt },
            workspace: { id: "/tree" },
          },
        ],
      } as never,
      read,
      { repository: "example/app", root: "/app" },
    );
    const turn =
      kind === "review" ? facts.reviews[0].turn : (facts.turns as never)[kind];
    return !!(turn as { rested?: boolean }).rested;
  };
  // A look of the timers, after this time.
  const look = async (ms = proofEvery) => {
    t.mock.timers.setTime(Date.now() + ms);
    shown.due();
    await shown.settled();
  };
  return { shown, state, check, look };
}

const pull = (headRefOid: string, conflicts?: boolean) => ({
  ...{ state: "OPEN" as const, number: 7 as const },
  ...{ headRefOid, conflicts },
});

test("Code is shown by an open pull request, or by a worktree with nothing to publish", async (t) => {
  const { state, check } = ended(t, "code");
  state.dirty = true;
  assert.equal(await check(), false);
  state.dirty = false;
  state.beyond = true;
  assert.equal(await check(), false);
  assert.equal(state.saved, undefined);
  state.beyond = false;
  assert.equal(await check(), true);
  assert.equal(state.saved, state.updatedAt);
});

test("A review is shown once each comment of its report is there", async (t) => {
  const { state, check, look } = ended(t, "review");
  state.pull = pull("base");
  assert.equal(await check(), false);
  state.report = { said: [{ number: 1 }, { number: 2 }] };
  state.threads = [{ id: "a", comments: 1, launch: "launch", number: 1 }];
  await look();
  assert.equal(state.asked, 0);
  state.threads.push({ id: "b", comments: 1, launch: "launch", number: 2 });
  await look();
  assert.equal(state.asked, 1);
  assert.ok(state.saved);
});

test("A correction is shown by its commit and by an answer to each comment", async (t) => {
  const { state, check } = ended(t, "fix");
  state.report = { commit: "next" };
  state.pull = pull("base");
  state.threads = [{ id: "thread", comments: 2 }];
  // The service does not show the commit yet.
  assert.equal(await check(), false);
  state.pull = pull("next");
  state.threads = [{ id: "thread", comments: 1 }];
  t.mock.timers.setTime(Date.now() + proofEvery);
  assert.equal(await check(), false);
  state.threads = [{ id: "thread", comments: 1, resolved: true }];
  t.mock.timers.setTime(Date.now() + proofEvery);
  assert.equal(await check(), true);
});

test("Solved conflicts are shown by a new commit and by what the service says of them", async (t) => {
  const { state, check } = ended(t, "conflicts");
  state.head = "base";
  state.pull = pull("base", false);
  assert.equal(await check(), false);
  state.head = "next";
  state.pull = pull("next");
  assert.equal(await check(), false);
  state.pull = pull("next", false);
  assert.equal(await check(), true);
});

test("Work that answers the final check is shown by its commit, or by a clean worktree", async (t) => {
  const { state, check } = ended(t, "final");
  state.pull = pull("base");
  state.dirty = true;
  state.report = { commit: "base" };
  assert.equal(await check(), false);
  state.dirty = false;
  assert.equal(await check(), true);
});

test("A pull request that the service does not list yet is looked for", async (t) => {
  const { state, check, look } = ended(t, "open");
  state.beyond = true;
  assert.equal(await check(), false);
  await look();
  assert.equal(state.asked, 0);
  state.pull = pull("base");
  await look();
  assert.equal(state.asked, 1);
});

test("Without a proof, the check is asked for after the two minutes", async (t) => {
  const { state, check, look } = ended(t, "fix");
  state.pull = pull("base");
  state.threads = [{ id: "thread", comments: 1 }];
  assert.equal(await check(), false);
  await look(settledAfter);
  assert.equal(state.asked, 0);
  await look(1000);
  assert.equal(state.asked, 1);
  assert.equal(state.saved, undefined);
});

test("A later end needs a proof of its own", async (t) => {
  const { state, check } = ended(t, "code");
  assert.equal(await check(), true);
  const first = state.saved;
  t.mock.timers.setTime(start + 60_000);
  state.updatedAt = new Date().toISOString();
  state.beyond = true;
  assert.equal(await check(), false);
  assert.equal(state.saved, first);
});

test("The service is asked once in 15 seconds at most, however often the check runs", async (t) => {
  const { state, check, look } = ended(t, "fix");
  state.pull = pull("base");
  state.threads = [{ id: "thread", comments: 1 }];
  await check();
  await check();
  await look(1000);
  await check();
  assert.deepEqual(state.reads, { pull: 0, findings: 1 });
  await look(proofEvery);
  assert.equal(state.reads.pull, 1);
});

test("With few points left, no look asks the service, and the two minutes stay", async (t) => {
  const { state, check, look } = ended(t, "fix");
  state.pull = pull("base");
  state.threads = [{ id: "thread", comments: 1 }];
  state.level = "reserve";
  await check();
  await look();
  await look();
  assert.equal(state.reads.pull, 0);
  assert.equal(state.reads.findings, 0);
  await look(settledAfter);
  assert.equal(state.asked, 1);
});

test("With few points left, the first check of an end reads no comment either", async (t) => {
  const { state, check } = ended(t, "review");
  state.pull = pull("base");
  state.report = { said: [{ number: 1 }] };
  state.level = "reserve";
  assert.equal(await check(), false);
  assert.deepEqual(state.reads, { pull: 0, findings: 0 });
});

test("With fewer points, the looks are 30 seconds apart", async (t) => {
  const { state, check, look } = ended(t, "fix");
  state.pull = pull("base");
  state.threads = [{ id: "thread", comments: 1 }];
  state.level = "saving";
  await check();
  await look(proofEvery);
  assert.equal(state.reads.pull, 0);
  await look(proofEvery);
  assert.equal(state.reads.pull, 1);
});

test("A later end takes the place of the older wait of the same launch", async (t) => {
  const { state, check, look } = ended(t, "fix");
  state.pull = pull("base");
  state.threads = [{ id: "thread", comments: 1 }];
  await check();
  t.mock.timers.setTime(start + 20_000);
  state.updatedAt = new Date().toISOString();
  await check();
  await look();
  assert.equal(state.reads.pull, 1);
});

test("Once the next step has its message, nothing looks for the code", async (t) => {
  const { state, check, look } = ended(t, "code");
  state.beyond = true;
  assert.equal(await check(), false);
  state.sent.push("open");
  state.pull = pull("base");
  await look();
  await look(settledAfter);
  assert.equal(state.asked, 0);
  assert.equal(state.saved, undefined);
});
