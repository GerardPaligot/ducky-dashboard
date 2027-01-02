import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { routes as shown } from "../../browser/demo/server.ts";
import { proposed } from "../../browser/demo/data/compass.ts";
import { read } from "../../browser/demo/state.ts";
import { addresses } from "../../command/dashboard/addresses.ts";
import { pageCalls } from "../../shared/page-calls.ts";
import { type CompassView } from "../../shared/schema/compass.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRoadmap } from "../../shared/schema/roadmaps.ts";
import { type ShownSplit } from "../../shared/schema/splits.ts";
import { createConfirmations } from "../confirmations.ts";
import { memory } from "../confirmations.fixture.ts";
import { type Context } from "../context.ts";
import { digest } from "../roadmaps-shape.ts";
import { ok, refuse, type Call, type Route } from "../route.ts";
import { actions } from "./index.ts";

// What each action of `ducky do` sends, from the invented data of the demo. The service tests
// in `command/do.test.ts` have the other ones, with what the service then does.

const now = Date.UTC(2026, 0, 2, 10);
const at = new Date(now).toISOString();
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// The projects of the demo have names for IDs, which the schemas of Ducky refuse.
const names = read().projects!.map((p) => p.id);
const idOf = (name: string) => uuid(names.indexOf(name) + 1);
const nameOf = (id: string) => names.find((name) => idOf(name) === id) ?? id;
const real = <T>(value: T): T =>
  JSON.parse(
    JSON.stringify(value).replace(/"(\w*[iI]d)":"([\w-]+)"/g, (all, key, id) =>
      names.includes(id) ? `"${key}":"${idOf(id)}"` : all,
    ),
  );

// What the demo answers at the address of the page. It does not change here.
const answers = new Map<string, Snapshot>();

function shows(
  path: string,
  query: Record<string, string> = {},
  params: Record<string, string> = {},
) {
  const key = JSON.stringify([path, query, params]);
  const known = answers.get(key);
  if (known) return known;
  const route = shown.find((r) => {
    const one =
      "call" in r ? { ...pageCalls[r.call], ...addresses[r.call] } : r;
    return one.method === "GET" && one.path === path;
  })!;
  const given = { params, query: new URLSearchParams(query), value: undefined };
  const answer = real(route.answer(given) as Snapshot);
  // The lessons of a team have no such ID either, and no action here reads them.
  const { lessons } = answer;
  if (lessons) answer.lessons = { ...lessons, team: undefined };
  answers.set(key, answer);
  return answer;
}

const demo = shows("/api/snapshot");

// A Ducky that knows what the demo shows, with these records.
const duckyWith = ({ projects, ...others }: { projects?: object } = {}) => ({
  projects: {
    list: () => demo.projects,
    assignment: () => undefined,
    ...projects,
  },
  work: { recent: async () => {} },
  projectView: (id: string) => ({
    recent: async () => shows("/api/projects/:id", {}, { id: nameOf(id) }),
  }),
  latest: { pulls: (one: unknown) => one, tasks: (one: unknown) => one },
  ...{ touchOf: () => undefined, changed: () => {} },
  correctionEngine: {
    shown: (id: string) =>
      shows("/api/lessons/corrections", { project: nameOf(id) }),
  },
  resultEngine: {
    show: async ({ id }: { id: string }) =>
      shows("/api/results", { project: nameOf(id) }),
  },
  ...others,
});

type Case = {
  name: string;
  project: string;
  input: Record<string, unknown>;
  // A part of what the page would send.
  sends: object;
  // What the overview has in place of the demo.
  data?: Partial<Snapshot>;
  // The same once it happened.
  then?: Partial<Snapshot>;
  // What else the draft reads.
  knows?: object;
  // The records before it happened, and after.
  before?: object;
  after?: object;
};

function world({ before, data, knows, name, then }: Case) {
  let isLost = false;
  let more = data;
  const sent: unknown[] = [];
  const store = memory();
  const confirmations = createConfirmations(store, () => now);
  const gets = ["/api/snapshot", "/api/known", "/api/projects/:id"].map(
    (path): Route => ({
      ...{ method: "GET", path },
      answer: ({ params }) =>
        ok({
          ...shows(path, {}, params.id ? { id: nameOf(params.id) } : {}),
          ...(path === "/api/snapshot" && more),
        }),
    }),
  );
  const { path } = actions.find((a) => a.name === name)!;
  const posts = [path].flat().map((path): Route => ({
    ...{ method: "POST", path },
    answer({ value }) {
      sent.push(JSON.parse(JSON.stringify(value)));
      return isLost ? refuse(504, "No answer.") : ok();
    },
  }));
  const knowing = (records?: object) =>
    confirmations.open(
      Object.assign(duckyWith(), knows, records, {
        confirmations,
      }) as unknown as Context,
      ...([actions, [...gets, ...posts] as Route[]] as const),
    );
  knowing(before);
  return {
    ...{ confirmations, sent },
    happens(records?: object) {
      more = then ?? data;
      knowing(records);
    },
    loses: () => void (isLost = true),
  };
}

const call = { query: new URLSearchParams(), remember() {} } as unknown as Call;

const splitOf = (number: number) =>
  demo.splits!.find((s) => s.taskId === `example/letters#${number}`)!;
const planOf = (number: number) =>
  demo.plans!.list.find(
    (p) => p.request.taskId === `example/recipes#${number}`,
  )!;
const resultOf = (number: number) =>
  demo.completions!.find((c) => c.taskId === `example/plants#${number}`)!;
const roadmap = demo.roadmaps!.find((r) => r.state.kind === "running")!;
const [, held, stopped] = roadmap.steps;
const lost: ShownRoadmap["steps"][number]["state"] = {
  ...{ kind: "stopped", reason: "Its plan stopped.", lost: true as const },
};
const third = splitOf(43).parts[2];
const design = demo.designs!.find((d) => d.state.kind === "missing")!;
const runOf = (project: string, number: number) =>
  demo.workflows!.runs.find(
    (r) => r.taskId === `example/${project}#${number}`,
  )!;
const skips = runOf("plants", 87);
const improvable = runOf("recipes", 43);
const reviewer = skips.steps.find((s) => s.reason)!.requestId!;
const untested = demo.health!.find((h) => h.state.kind === "untested")!;
const [cleanup] = demo.garden!.cleanups;
const [look] = demo.garden!.looks;
const [lessons] = demo.lessons!.list;
const [ownStart] = demo.ownBots!.waiting;
const [goal] = demo.goals!;
const teammate = (name: string, sourceId: string) =>
  demo.bots!.find((b) => b.name === name && b.sourceId.endsWith(sourceId))!;
const chat = demo.chats!.find(
  (c) => c.botId === teammate("Assistant", "android").id,
)!;
const owner = demo.bots!.find((b) => b.id === ownStart.botId)!;

// The records that the lookup of a lost answer reads.
const storeOf = (value: unknown) => ({ get: () => value, of: () => [value] });
const began = {
  projects: {
    list: () => demo.projects,
    assignment: () => ({ status: "started" }),
  },
};
const uncertain = {
  projects: {
    list: () => demo.projects,
    assignment: () => ({ status: "uncertain" }),
  },
};
const walked = (launchId: string, state: object) => ({
  launch: { requestId: launchId },
  state,
});
const stepIn = (launchId: string, state: object) => ({
  roadmaps: storeOf({ steps: [walked(launchId, state)] }),
});
const start = {
  ...{
    by: "you",
    botId: owner.id,
    on: "task:example/letters#43",
    createdAt: at,
  },
};
const clicked = (request: object) => ({
  splits: storeOf({ clicked: digest(request) }),
});
const told = (value: { events: object[] }) => ({
  completions: storeOf({ events: [...value.events, { kind: "over", at }] }),
});

// What an agent proposes there.
const { decisions, proposal } = real(proposed(uuid(103)));
const line = proposal!.principles.find((l) => l.change !== "kept")!;
const question = proposal!.questions.find((q) => !q.answer)!;
const view = shows("/api/compass", {
  project: "plants",
}) as unknown as CompassView;
const compassWith = (more: object = {}) => ({
  compassEngine: { view: async () => ok({ ...view, ...more }) },
});
const aboutProposal = compassWith({ decisions, proposal });
const proposalWith = (more: object) => ({
  compass: { proposals: storeOf({ ...proposal, ...more }) },
});
const compassCase = view.test!.cases[0];

const judged = { by: "you", at };
const url = "https://github.com/example/plants/pull/97";
const resultsWith = (more: object) => ({
  results: {
    ...{ judgments: () => [], causes: () => [], workCauses: () => [] },
    ...more,
  },
});

const inBrowser = { project: "browser" };
const inPlants = { project: "plants" };
const inLetters = { project: "letters" };
const inRecipes = { project: "recipes" };

const version = (split: ShownSplit) => ({
  ...{ id: split.id, version: split.version },
});

const cases: Case[] = [
  {
    ...{ name: "plan-start", ...inRecipes, input: { task: "54" } },
    sends: { type: "start", id: planOf(54).id },
    before: { designs: { ofWork: () => undefined } },
    after: began,
  },
  {
    ...{ name: "plan-wait", ...inRecipes, input: { task: "57" } },
    sends: { type: "wait", id: planOf(57).id },
  },
  {
    ...{ name: "design-skip", ...inRecipes, input: { task: "58" } },
    sends: { type: "skip", id: design.id },
    knows: { designEngine: { read: async () => ({}) } },
    before: { designs: storeOf(undefined) },
    after: { designs: storeOf({ end: { kind: "skipped" } }) },
  },
  {
    ...{ name: "split-whole", ...inLetters, input: { task: "42" } },
    sends: { type: "whole", ...version(splitOf(42)) },
    before: { splits: storeOf(splitOf(42)) },
    after: clicked({ type: "whole", ...version(splitOf(42)) }),
  },
  {
    ...{ name: "split-go-on", ...inLetters, input: { task: "43" } },
    sends: { type: "goOn", ...version(splitOf(43)), digest: "new" },
    data: { splits: [{ ...splitOf(43), changed: "new" }] },
    before: { splits: storeOf(splitOf(43)) },
    after: clicked({ type: "goOn", ...version(splitOf(43)), digest: "new" }),
  },
  {
    ...{ name: "split-leave", ...inLetters, input: { task: "43", part: "3" } },
    sends: { type: "leave", id: splitOf(43).id, launchId: third.launchId },
    before: {
      splits: storeOf({ parts: [walked(third.launchId, held.state)] }),
    },
    after: {
      splits: storeOf({ parts: [walked(third.launchId, { kind: "left" })] }),
    },
  },
  {
    ...{ name: "roadmap-retry", ...inRecipes },
    input: { plan: roadmap.id, step: "2" },
    sends: { type: "retry", id: roadmap.id, launchId: held.launchId },
    before: stepIn(held.launchId, held.state),
    // A new try has a new launch.
    after: stepIn(uuid(1), { kind: "working" }),
  },
  {
    ...{ name: "roadmap-without", ...inRecipes },
    input: { plan: roadmap.id, step: "3" },
    sends: { type: "without", id: roadmap.id, launchId: stopped.launchId },
    data: {
      roadmaps: [
        {
          ...roadmap,
          steps: roadmap.steps.map((s) =>
            s === stopped ? { ...s, state: lost } : s,
          ),
        },
      ],
    },
    before: stepIn(stopped.launchId, lost),
    after: stepIn(stopped.launchId, { kind: "waiting" }),
  },
  {
    ...{ name: "roadmap-leave", ...inRecipes },
    input: { plan: roadmap.id, step: "3" },
    sends: { type: "leave", id: roadmap.id, launchId: stopped.launchId },
    before: stepIn(stopped.launchId, stopped.state),
    after: stepIn(stopped.launchId, { kind: "left" }),
  },
  {
    ...{ name: "chat-ask", ...inBrowser },
    input: { bot: "Assistant", text: "What is next?" },
    sends: { type: "ask", chat: chat.id, instructions: "What is next?" },
    before: uncertain,
    after: began,
  },
  {
    ...{ name: "chat-link", ...inLetters },
    input: { agent: "paseo:one", bot: "Assistant" },
    sends: { type: "link", agentId: "paseo:one" },
  },
  {
    ...{ name: "chat-unlink", ...inBrowser, input: { bot: "Assistant" } },
    sends: { type: "unlink", id: chat.id },
  },
  {
    ...{ name: "chat-name", ...inBrowser, input: { bot: "Assistant" } },
    sends: { type: "name", id: chat.id },
  },
  {
    ...{ name: "review", ...inPlants, input: { task: "87" } },
    sends: { type: "review", id: skips.id, requestId: reviewer },
    before: {
      workflows: { run: () => ({ skipped: { reasons: { [reviewer]: "-" } } }) },
    },
    after: { workflows: { run: () => ({ skipped: { reasons: {} } }) } },
  },
  {
    ...{ name: "improve", ...inRecipes, input: { task: "43" } },
    sends: {
      ...{ type: "improve", id: improvable.id },
      findings: improvable.result!.toRead,
    },
    before: { workflows: { run: () => improvable } },
    after: { workflows: { run: () => ({ improved: [{ at }] }) } },
  },
  {
    ...{ name: "talk", ...inRecipes, input: { task: "43" } },
    sends: { work: improvable.id },
    before: uncertain,
    after: began,
  },
  {
    ...{ name: "work-dismiss", ...inRecipes, input: { task: "34" } },
    sends: { type: "dismiss", id: runOf("recipes", 34).id },
  },
  {
    ...{ name: "completion-send", ...inPlants },
    input: { task: "112", text: "Yes." },
    sends: { type: "send", id: resultOf(112).id, text: "Yes." },
    before: { completions: storeOf(resultOf(112)) },
    after: told(resultOf(112)),
  },
  {
    ...{ name: "completion-stop", ...inPlants, input: { task: "114" } },
    sends: { type: "stop", id: resultOf(114).id },
    // Its agent just ended.
    data: {
      completions: [
        { ...resultOf(114), events: resultOf(114).events.slice(0, 1) },
      ],
    },
    before: { completions: storeOf({ events: [0] }) },
    after: told(resultOf(114)),
  },
  {
    ...{ name: "completion-resume", ...inPlants, input: { task: "114" } },
    sends: { type: "resume", id: resultOf(114).id },
    data: { completions: [{ ...resultOf(114), restored: true }] },
    before: { completions: storeOf(resultOf(114)) },
    after: told(resultOf(114)),
  },
  {
    ...{ name: "completion-leave", ...inPlants, input: { task: "121" } },
    sends: { type: "leave", id: resultOf(121).id },
  },
  {
    ...{ name: "goal", ...inPlants },
    input: { task: "83", text: "Only the list." },
    sends: { id: goal.id, text: "Only the list." },
    before: { completions: storeOf({ events: [] }) },
    after: {
      completions: storeOf({ events: [{ kind: "sent", about: "goal", at }] }),
    },
  },
  {
    ...{ name: "lesson-never", ...inPlants },
    input: { correction: "check:demo:1" },
    sends: { type: "never", correction: "check:demo:1", on: true },
    after: {
      correctionEngine: { shown: () => [{ id: "check:demo:1", never: true }] },
    },
  },
  {
    ...{ name: "lesson-reopen", ...inPlants, input: {} },
    sends: { type: "reopen", id: lessons.id },
  },
  {
    ...{ name: "garden-close", ...inPlants, input: {} },
    sends: { type: "close", id: look.id },
    data: {
      garden: {
        ...demo.garden!,
        looks: [
          { ...look, state: { kind: "stopped", at, reason: "It ended." } },
        ],
      },
    },
    before: { garden: { looks: storeOf(look) } },
    after: { garden: { looks: storeOf({ state: { kind: "closed" } }) } },
  },
  {
    ...{ name: "garden-reopen", ...inPlants, input: { cleanup: cleanup.id } },
    sends: { type: "reopen", id: cleanup.id },
  },
  {
    ...{ name: "garden-leave", ...inPlants, input: { cleanup: cleanup.id } },
    sends: { type: "leave", id: cleanup.id },
  },
  {
    ...{ name: "own-start", ...inLetters },
    input: { bot: owner.name, on: "43" },
    sends: { type: "start", bot: owner.id },
    before: { ownBots: { starts: storeOf({ ...start, by: "chief" }) } },
    after: { ownBots: { starts: storeOf(start) } },
  },
  {
    ...{ name: "own-refuse", ...inLetters, input: {} },
    sends: { type: "refuse", id: ownStart.id },
    before: { ownBots: { starts: storeOf(ownStart) } },
    after: { ownBots: { starts: storeOf({ state: { kind: "over" } }) } },
  },
  {
    ...{ name: "own-try", ...inLetters },
    input: { name: "Reader", when: "A task is old.", on: "task" },
    sends: { type: "try", name: "Reader", writes: false },
    before: { ownBots: { questions: storeOf({ createdAt: at }) } },
    after: {
      ownBots: { questions: storeOf({ createdAt: at, trial: {} }) },
    },
  },
  {
    ...{ name: "result", ...inPlants },
    input: { say: "judge", of: "97", value: "test", finding: "9701" },
    sends: { type: "judge", pull: 97, id: "9701", importance: "test" },
    before: resultsWith({}),
    after: resultsWith({
      judgments: (of: string) =>
        of === url ? [{ ...judged, id: "9701" }] : [],
    }),
  },
  {
    ...{ name: "result", ...inPlants },
    input: { say: "group", of: "97", finding: "9701" },
    sends: { type: "group", pull: 97, id: "9701" },
    before: resultsWith({
      judgments: () => [{ ...judged, by: "lead", id: "9701" }],
    }),
    after: resultsWith({ judgments: () => [{ ...judged, id: "9701" }] }),
  },
  {
    ...{ name: "result", ...inPlants },
    input: { say: "cause", of: "97", value: "96" },
    sends: { type: "cause", item: { pull: 97 }, cause: 96 },
    before: resultsWith({ causes: () => [{ item: { pull: 97 }, cause: 95 }] }),
    after: resultsWith({ causes: () => [{ item: { pull: 97 }, cause: 96 }] }),
  },
  {
    ...{ name: "compass-answer", ...inPlants, knows: aboutProposal },
    input: { question: question.id, text: "Save it." },
    sends: { type: "answer", id: proposal!.id, question: question.id },
    before: proposalWith({}),
    after: proposalWith({ questions: [{ ...question, answer: "Save it." }] }),
  },
  {
    ...{ name: "compass-test", ...inPlants, input: {} },
    ...{ knows: compassWith(), sends: { type: "test" } },
    before: { compass: { tests: storeOf({ createdAt: "2026-01-01" }) } },
    after: { compass: { tests: storeOf({ createdAt: at }) } },
  },
  {
    ...{ name: "compass-judge", ...inPlants, knows: compassWith() },
    input: { case: compassCase.id, wrong: "answer" },
    sends: { type: "judge", test: view.test!.id, case: compassCase.id },
    before: { compass: { tests: storeOf({ cases: [compassCase] }) } },
    after: {
      compass: {
        tests: storeOf({ cases: [{ ...compassCase, judged: "answer" }] }),
      },
    },
  },
  {
    ...{ name: "compass-order", ...inPlants, knows: aboutProposal },
    input: { kind: "principles", lines: [line.id] },
    sends: { type: "order", id: proposal!.id, lines: [line.id] },
  },
  {
    ...{ name: "compass-reopen", ...inPlants, knows: aboutProposal },
    ...{ input: {}, sends: { type: "reopen", id: proposal!.id } },
  },
  {
    ...{ name: "rerun", project: "browser", input: {} },
    sends: { commit: untested.commit },
    then: {
      health: [{ ...untested, state: { kind: "running", red: true } }],
    },
  },
];

for (const one of cases)
  test(`ducky do ${[one.name, one.input.say].join(" ").trim()}`, async () => {
    const { confirmations, happens, loses, sent } = world(one);
    const { needsCode } = actions.find((a) => a.name === one.name)!;
    const ask = {
      ...{ action: one.name, projectId: idOf(one.project), input: one.input },
    };
    const sends = () => {
      assert.equal(sent.length, 1);
      assert.partialDeepStrictEqual(sent[0], one.sends);
    };
    if (!needsCode) {
      assert.equal((await confirmations.propose(ask)).state, "refused");
      assert.deepEqual(sent, []);
      const done = await confirmations.runNow(ask, call);
      assert.equal(done.state, "done", JSON.stringify(done));
      return sends();
    }
    await assert.rejects(confirmations.runNow(ask, call), /needs a code/);
    const shown = await confirmations.propose(ask);
    assert.ok(shown.state === "shown", JSON.stringify(shown));
    assert.deepEqual(sent, []);
    loses();
    const confirm = () =>
      confirmations.confirm({ ...ask, code: shown.code }, call);
    assert.equal((await confirm()).state, "unknown");
    sends();
    // The same code finds in the records that it happened, and sends nothing again.
    happens(one.after);
    const found = await confirm();
    assert.equal(found.state, "done", JSON.stringify(found));
    sends();
  });
