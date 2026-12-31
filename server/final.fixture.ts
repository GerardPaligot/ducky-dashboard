import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { checkPath, checkState, lastCheck } from "../shared/final.ts";
import { reviewPath } from "../shared/local.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type AskReason,
  type Recommendation,
  type Target,
  type Verdict,
} from "../shared/schema/checks.ts";
import { type SentRow } from "../shared/schema/proofs.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type SentReport } from "../shared/schema/reports.ts";
import { type ChangedFile } from "../shared/schema/rules.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

export const healer = uuid(31);

// A pull request that Ducky can merge.
export const mergeable: Partial<PR> = {
  ...{ ci: "passed", mine: true, conflicts: false, unresolved: 0 },
  mergeState: "allowed",
};

export const setMerger = async (
  w: Pick<World, "post" | "root">,
  by: "you" | "lead",
) =>
  assert.equal(
    (await w.post("workflows", { type: "merging", sourceId: w.root, by }))
      .status,
    200,
  );

export const guard = (w: World, ...guarded: string[]) =>
  w.post("workflows", { type: "guard", sourceId: w.root, guarded });

// A project where the Chief of Staff checks the work, which is written and open.
export async function written(
  t: TestContext,
  {
    by = "lead",
    byYou,
    heal,
    byMinute,
    pull,
    settings,
    tool,
  }: {
    by?: "you" | "lead";
    byYou?: true;
    // The project also has a bot that fixes CI.
    heal?: true;
    // Only the check of each minute runs, also after an answer.
    byMinute?: true;
    pull?: Partial<PR>;
    settings?: Partial<Workflow>;
    tool?: OrchestratorId;
  } = {},
) {
  const w = await world(
    t,
    { ...automatic, review: undefined, final: lead, ...settings },
    tool,
  );
  if (byMinute) w.byMinute();
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  if (by === "lead") await setMerger(w, by);
  if (heal) {
    const bot: Bot = {
      ...w.bots[2],
      ...{ id: healer, name: "Medic", kind: "implementer" },
    };
    w.bots.push(bot);
    await w.post("bots", { type: "save", bots: [bot] });
    w.workflow.ci = healer;
    await w.post("workflows", { type: "save", workflow: w.workflow });
  }
  const request = await w.launch(w.approved({}, undefined, byYou));
  // The conversation of the task starts after its first agent.
  await w.observe();
  w.write(request);
  w.openPull(request, { ...mergeable, ...pull });
  return Object.assign(w, { request });
}

// The key of what a message asks for. The one of the conversation comes before it.
export const keyOf = (prompt: string) =>
  [...prompt.matchAll(/Authorization: Bearer ([\w-]{43})"/g)].at(-1)![1];

// The prompts of the checks that started, in their order.
export const checkers = (w: Pick<World, "state">) =>
  w.state.asked.filter((s) => s.prompt.includes(checkPath));

export async function ask(
  w: Pick<World, "page" | "state">,
  body?: object,
  key = keyOf(checkers(w).at(-1)!.prompt),
  path = checkPath,
) {
  const response = await fetch(w.page().origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + key,
      ...(body && { "content-type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

// Each answer, without its reason.
export const merge = { answer: "merge" } as const;
export const back = {
  answer: "back",
  to: "findings",
  newCommit: true,
} as const;
export const question: Short = {
  ...{ answer: "ask", question: "Is this fine?", because: "loss" },
  recommend: { do: "send", message: "Keep the old rows." },
};

export const proof: Short = {
  ...{ answer: "review", reason: "Nobody measured the time." },
  points: ["The list opens in one second."],
};

type Short = Pick<Verdict, "answer"> & {
  to?: Target;
  newCommit?: boolean;
  question?: string;
  because?: AskReason;
  recommend?: Recommendation;
  decisions?: string[];
  toTry?: string;
  reason?: string;
  points?: string[];
  reviewer?: string;
  proof?: SentRow[];
};

// One line that the check read in the code.
export const row = (
  number = 1,
  more: Partial<Exclude<SentRow, { sameAs: number }>> = {},
): SentRow => ({
  ...{ number, about: "The order " + number, state: "works" },
  ...(!more.state &&
    !more.from && {
      proof: { kind: "code", how: "docs/guide.md", result: "It says so." },
    }),
  ...more,
});

// Work without a task has four criteria of its own.
const proven = (w: Pick<World, "state">) =>
  checkers(w).at(-1)?.prompt.includes("This work has no task.")
    ? [row(1), row(2), row(3), row(4)]
    : [row()];

export const verdictOf = (w: World, verdict: Short) => ({
  ...{ commit: w.state.pull!.headRefOid, reason: "Read all of it." },
  decisions: [],
  ...(verdict.answer === "merge" && { proof: proven(w) }),
  ...verdict,
});

// The agent of the last check answers, and ends.
export async function answer(w: World, verdict: Short) {
  const { status, body } = await ask(w, verdictOf(w, verdict));
  assert.equal(status, 200, JSON.stringify(body));
  w.end(w.agent(checkers(w).at(-1)!.requestId));
}

export async function checking(...given: Parameters<typeof written>) {
  const w = await written(...given);
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  return w;
}

// What a bot sends to Ducky about its work. A reviewer adds how many findings it has.
export const reportOf = (
  commit: string | undefined,
  more: Partial<SentReport> = {},
): SentReport => ({
  commit: commit!,
  checked: [
    { what: "The order", how: "npm test", result: "All 12 tests pass." },
  ],
  notChecked: [],
  ...more,
});

// A bot sends its report with the key of its prompt.
export const sendsReport = (
  w: Pick<World, "page" | "state">,
  prompt: string,
  report: SentReport,
) => ask(w, { report }, keyOf(prompt), reviewPath);

export const pushes = (w: World) =>
  w.pull({
    headRefOid: crypto.randomUUID().replaceAll("-", "").padEnd(40, "0"),
  });

// Where the last check is, and why.
export async function lastState(w: World) {
  const state = checkState(lastCheck(await w.run())!);
  return "reason" in state ? `${state.kind}: ${state.reason}` : state.kind;
}

export const changes = (
  path: string,
  status: ChangedFile["status"] = "changed",
) => [{ path, status, lines: 1 }];
