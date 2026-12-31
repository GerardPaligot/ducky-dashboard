import { type TestContext } from "node:test";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import assert from "node:assert/strict";
import {
  completionOf,
  describeCompletion,
  endPath,
  judgePath,
  seenAt,
} from "../shared/completions.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { ask, keyOf, setMerger } from "./final.fixture.ts";
import {
  automatic,
  lead,
  taskId,
  world,
  type World,
} from "./workflows.fixture.ts";

type Comment = { url: string; body: string; at: string; by?: string };

export const finding = "The old tabs stay open because nothing closes them.";

export const finished = { answer: "finished", result: finding };

export const asking = {
  ...{ answer: "ask", because: "scope", question: "Do the old tabs count?" },
  recommend: "Yes, they do.",
};

export const complete = {
  answer: "complete",
  reason: "Each criterion is met.",
};

// GitHub with one issue, and what Ducky writes there.
export function issueOf(w: Pick<World, "services" | "state">) {
  const { state } = w;
  const hub = {
    // The lists of Ducky have it while it is open.
    get open() {
      return !state.closed.includes(taskId);
    },
    set open(value: boolean) {
      state.closed = state.closed.filter((id) => id !== taskId);
      if (!value) state.closed.push(taskId);
    },
    reopened: false,
    digest: "first",
    comments: [] as Comment[],
    // Each write, in its order.
    writes: [] as string[],
    // Runs after GitHub did what it was asked, so what it throws is a lost answer.
    lost: undefined as (() => void) | undefined,
    // Runs before GitHub closes the issue.
    closing: undefined as (() => unknown) | undefined,
    audience: "private" as "private" | "public",
  };
  const online = () => {
    if (w.state.githubDown) throw Error("private");
  };
  Object.assign(w.services, {
    readTaskState: async () => {
      online();
      return {
        title: "Issue 1",
        state: hub.open ? "open" : "complete",
      } as const;
    },
    readTaskDetail: async (id: string) => {
      online();
      return { id, title: "Issue 1", url: "", digest: hub.digest };
    },
    readCommenter: async () => {
      online();
      return { account: "sample-owner", audience: hub.audience };
    },
    async readTaskToClose() {
      online();
      const { digest, open, reopened } = hub;
      return { digest, open, reopened };
    },
    async readTaskComments() {
      online();
      return structuredClone(hub.comments);
    },
    async commentTask(id: string, body: string) {
      online();
      const url = `https://github.com/example/app/issues/1#issuecomment-${hub.comments.length + 1}`;
      hub.comments.push({
        ...{ url, body, at: new Date().toISOString(), by: "sample-owner" },
      });
      hub.writes.push("comment " + id);
      hub.lost?.();
      return url;
    },
    async closeTask(id: string) {
      online();
      await hub.closing?.();
      hub.open = false;
      hub.reopened = false;
      hub.writes.push("close " + id);
      hub.lost?.();
    },
    settleClosing: () => {},
  } satisfies Partial<World["services"]>);
  return hub;
}

// The prompts of the checks of a result, in their order.
export const judges = (w: Pick<World, "state">) =>
  w.state.asked.filter((s) => s.prompt.includes(judgePath));

// An agent at work on a task that needs no pull request, in a project where the Chief of
// Staff checks the results.
export async function investigating(
  t: TestContext,
  {
    by = "lead",
    prepare,
    request: more = {},
    settings,
  }: {
    by?: "you" | "lead";
    // Before the agent starts.
    prepare?: (w: World) => Promise<unknown>;
    request?: Partial<LaunchRequest>;
    settings?: Partial<Workflow>;
  } = {},
) {
  const w = await world(t, {
    ...{ ...automatic, review: undefined, final: lead, ...settings },
  });
  const hub = issueOf(w);
  if (by === "lead") await setMerger(w, by);
  await prepare?.(w);
  const request = {
    ...w.approved({ profile: "investigator", bot: undefined, ...more }),
    ...(more.profile !== "auto" && { workflow: undefined }),
  };
  await w.launch(request);
  const { requestId } = request;
  const agent = w.agent(requestId);
  const e = Object.assign(w, {
    ...{ hub, request, id: requestId, author: agent },
    // What the agent of the task got last.
    given: () =>
      w.state.sent.findLast((s) => s.id === agent)?.prompt ??
      w.state.started.find((s) => s.requestId === requestId)!.prompt,
    say: (body: object, key = keyOf(e.given())) => ask(w, body, key, endPath),
    // The agent answers, and ends.
    async ends(body: object) {
      const { status, body: got } = await e.say(body);
      assert.equal(status, 200, JSON.stringify(got));
      w.end(agent);
    },
    async judge(body: object) {
      const last = judges(w).at(-1)!;
      const { status, body: got } = await ask(
        ...([w, body, keyOf(last.prompt), judgePath] as const),
      );
      assert.equal(status, 200, JSON.stringify(got));
      w.end(w.agent(last.requestId));
    },
    // Ducky looks until nothing more follows by itself.
    async look() {
      for (let i = 0; i < 3; i++) await w.observe();
    },
    // One that is over is on the page of its project only.
    shown: async () =>
      (await w.read()).completions!.find((c) => c.id === requestId) ??
      (
        (await w.get("projects/" + w.project.id)).body as Snapshot
      ).completions?.find((c) => c.id === requestId),
    // The label and the reason of the task.
    async says() {
      const { label, needsYou, reason } = describeCompletion(
        (await e.shown())!,
        Date.now(),
      );
      return [label, ...(needsYou ? ["needs you"] : []), reason]
        .filter(Boolean)
        .join(" · ");
    },
    current: async () => completionOf((await w.read()).completions, taskId),
    async click(type: string, words: object = {}) {
      const at = seenAt((await e.shown())!);
      return w.post("completions", { type, id: requestId, at, ...words });
    },
  });
  return e;
}

export type Ends = Awaited<ReturnType<typeof investigating>>;

// Its result is ready for the check, which was asked for.
export async function judging(...given: Parameters<typeof investigating>) {
  const e = await investigating(...given);
  await e.ends(finished);
  await e.look();
  assert.equal(judges(e).length, 1, await e.says());
  return e;
}
