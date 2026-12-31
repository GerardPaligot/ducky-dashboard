import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { endPath } from "../shared/completions.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  type ProposedPart,
  type ShownPart,
  type ShownSplit,
  type Split,
  type SplitRequest,
} from "../shared/schema/splits.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { type Written } from "../shared/schema/written.ts";
import { splitPath } from "../shared/splitting.ts";
import { toTask } from "../shared/written.ts";
import { keyOf } from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { leadWorld, task } from "./roadmaps.fixture.ts";
import { NotThere } from "./sources/roles.ts";
import { type Home, uuid } from "./workflows.fixture.ts";

export const researcher = uuid(41);
export const architect = uuid(42);

export const criteria = [
  "The old tabs close.",
  "A test says so.",
  "The guide says it.",
];

// What the Assistant sends without a question.
export const found = {
  ...{ answer: "found", findings: "The tabs are in `tabs.ts`." },
};

export const question = {
  question: "Which tabs count?",
  choices: ["All of them", "Only the pinned ones"],
  recommend: "All of them",
};

export const goal = "Nobody sees an old tab.";

// The part that covers the criterion with this number.
export const part = (n: number, more: Partial<ProposedPart> = {}) => ({
  ...{ title: "Part " + n, goal: `Goal ${n} is true.` },
  criteria: [{ text: `Criterion ${n} is met.`, covers: [n] }],
  notIncluded: [],
  ...more,
});

export const proposal = (...parts: ReturnType<typeof part>[]) => ({
  ...{ answer: "split", goal },
  parts: parts.length ? parts : [part(1), part(2), part(3)],
});

// "over stopped", or only the kind.
export const stateOf = ({ state }: ShownSplit) =>
  state.kind === "over" ? `over ${state.how}` : state.kind;

type Clicked<T = SplitRequest> = T extends { version: number }
  ? Omit<T, "id" | "version">
  : never;

// A project with an Assistant and an Architect, and a task with three criteria.
export async function splitWorld(
  t: TestContext,
  { home, settings }: { settings?: Partial<Workflow>; home?: Home } = {},
) {
  const l = await leadWorld(t, settings ?? { on: false }, home);
  const { w } = l;
  const whole = home?.idOf(1) ?? task(1);
  Object.assign(l.tasks.get(whole)!, { criteria });
  const bots = (["assistant", "architect"] as const).map((kind, i): Bot => ({
    ...{ ...l.bot, id: [researcher, architect][i], kind },
    name: ["Reader", "Splitter"][i],
  }));
  await l.ok("bots", { type: "save", bots });
  const read = <T>(sql: string): T[] => {
    const db = new DatabaseSync(w.dbPath, { readOnly: true });
    const rows = db.prepare(sql).all();
    db.close();
    return rows.map((row) => JSON.parse(row.record as string) as T);
  };
  const works = () => read<Written>("SELECT record FROM writtenWorks");
  // What Ducky itself holds, as its real source reads it.
  const { readTaskDetail } = w.services;
  w.services.readTaskDetail = async (id, ...rest) => {
    if (!id.startsWith("work:")) return readTaskDetail(id, ...rest);
    const work = works().find((x) => x.id === id);
    if (!work) throw new NotThere("Ducky does not have this work any more.");
    return { ...toTask(work), digest: work.text };
  };
  const launchOf = (requestId: string) =>
    w.state.started.find((x) => x.requestId === requestId);
  const pullNumbers = new Map<string, number>();
  const s = {
    ...{ ...l, task: whole, launchOf, works },
    // As Ducky stores it, with its launches.
    stored: () => read<Split>("SELECT record FROM splits").at(-1)!,
    form: (more: Partial<ApprovedLaunch> = {}): ApprovedLaunch => {
      const launch = { ...w.approved({ taskId: whole }), ...more };
      return w.workflow.on ? launch : { ...launch, workflow: undefined };
    },
    post: (request: object): ReturnType<typeof w.post> =>
      w.post("splits", request),
    // The owner turns on “Refine first” and starts the task.
    async refine(
      launch: ApprovedLaunch = s.form(),
      more: object = {},
    ): Promise<ApprovedLaunch> {
      const answer = await s.post({ type: "start", launch, ...more });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      await l.look();
      return launch;
    },
    async shown(): Promise<ShownSplit> {
      return (await w.read()).splits!.at(-1)!;
    },
    async click(request: Clicked): ReturnType<typeof w.post> {
      const { id, version } = await s.shown();
      return s.post({ ...request, id, version });
    },
    async clicks(request: Clicked): Promise<void> {
      const { body, status } = await s.click(request);
      assert.equal(status, 200, JSON.stringify(body));
      await l.look();
    },
    // The start that the page shows, tried again or left out.
    async solve(
      type: "leave" | "retry",
      launchId: string,
    ): ReturnType<typeof w.post> {
      return s.post({ type, id: (await s.shown()).id, launchId });
    },
    ask: (requestId: string, body?: object): ReturnType<typeof l.ask> =>
      l.ask(
        ...([
          body ? "POST" : "GET",
          body,
          { authorization: "Bearer " + keyOf(launchOf(requestId)!.prompt) },
          splitPath,
        ] as const),
      ),
    async current(): Promise<string> {
      const { propose, research, state } = await s.shown();
      return (state.kind === "research" ? research : propose)!.launchId;
    },
    // The agent that prepares the split answers, and ends.
    async says(answer: object): Promise<void> {
      const id = await s.current();
      const { body, status } = await s.ask(id, answer);
      assert.equal(status, 200, JSON.stringify(body));
      w.end(w.agent(id));
      await l.look();
    },
    // Until the owner can approve the split.
    async proposes(
      answer: object = proposal(),
      launch?: ApprovedLaunch,
    ): Promise<void> {
      await s.refine(launch);
      await s.says(found);
      await s.says(answer);
    },
    async runs(answer?: object, launch?: ApprovedLaunch): Promise<void> {
      await s.proposes(answer, launch);
      await s.clicks({ type: "approve" });
    },
    async part(n: number): Promise<ShownPart> {
      return (await s.shown()).parts[n - 1];
    },
    // "1 working, 2 waiting"
    async parts(): Promise<string> {
      const { parts } = await s.shown();
      return parts.map((p, i) => `${i + 1} ${p.state.kind}`).join(", ");
    },
    // The parts whose agents started, by their titles and in their order.
    startedParts(): string[] {
      const known = s.stored().parts;
      return w.state.started.flatMap(
        (x) =>
          known.find((p) => p.launch.requestId === x.requestId)?.title ?? [],
      );
    },
    async opens(n: number): Promise<(typeof l.pulls)[number]> {
      const { launchId } = await s.part(n);
      memory.commit(join(w.trees, launchId), "Work " + n);
      w.end(w.agent(launchId));
      const number = 71 + pullNumbers.size;
      pullNumbers.set(launchId, number);
      const pull = {
        ...{ number, branch: launchBranch(launchId), title: "Change " + n },
        ...{ state: "OPEN" as const, base: "main" },
      };
      l.pulls.push(pull);
      return l.pulls.at(-1)!;
    },
    // A part from its agent to its merge.
    async merges(n: number): Promise<void> {
      l.merge(await s.opens(n));
      await l.look();
    },
    // The agent of a part says how it ended, and ends.
    async ends(n: number, body: object): Promise<void> {
      const { launchId } = await s.part(n);
      const answer = await l.ask(
        ...([
          "POST",
          body,
          { authorization: "Bearer " + keyOf(launchOf(launchId)!.prompt) },
          endPath,
        ] as const),
      );
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      w.end(w.agent(launchId));
      await l.look();
    },
    async done(n: number): ReturnType<typeof w.post> {
      return w.post("written/done", { id: (await s.part(n)).taskId });
    },
  };
  return s;
}

export type SplitWorld = Awaited<ReturnType<typeof splitWorld>>;
