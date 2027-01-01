// A project with a Chief of Staff and two bots with a job of the owner. One reads new tasks,
// and one changes code after a merge.
import { DatabaseSync } from "node:sqlite";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { launchBranch } from "../shared/launch.ts";
import { listKey } from "../shared/tasks.ts";
import { ownPath } from "../shared/own-bots.ts";
import { type ChooserFacts } from "../shared/own-prompts.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type OwnJob } from "../shared/schema/own-job.ts";
import {
  type OwnAnswer,
  type OwnBotsRequest,
  type OwnQuestion,
  type OwnStart,
  type SavedEvent,
  type ShownOwnBots,
} from "../shared/schema/own-bots.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { type Written } from "../shared/schema/written.ts";
import { toTask } from "../shared/written.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { leadWorld, task } from "./roadmaps.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

export const reader = uuid(51);
export const writer = uuid(52);

export const jobOf = (more: Partial<OwnJob> = {}): OwnJob => ({
  ...{ when: "A new task comes in.", on: "task", writes: false },
  ...{ asks: false, perDay: 5, ...more },
});

// A pull request of the project, as the lists show it.
export const pullOf = (number: number, more: Partial<PR> = {}): PR => ({
  ...{ number, title: "Change " + number, branch: "topic-" + number },
  url: "https://github.com/example/app/pull/" + number,
  ...{ baseRefName: "main", headRefOid: "a".repeat(40), draft: false },
  ...{ isCrossRepository: false, review: "unknown", ci: "pending" },
  taskIds: [task(1)],
  ...more,
});

export async function ownWorld(
  t: TestContext,
  {
    jobs = { [reader]: jobOf() },
    ...settings
  }: Partial<Workflow> & { jobs?: Record<string, OwnJob> } = {},
) {
  const l = await leadWorld(t, { on: false, ...settings });
  const { w } = l;
  const { readProjectSources, readSources, readTaskDetail } = w.services;
  // What Ducky itself holds, as its real source reads it.
  w.services.readTaskDetail = (id, ...rest) =>
    (id.startsWith("work:") ? fakeServices.readTaskDetail : readTaskDetail)(
      id,
      ...rest,
    );
  const withWorks = <T extends { tasks: Task[] }>(found: T): T => ({
    ...found,
    tasks: [...found.tasks, ...o.works().map(toTask)],
  });
  w.services.readProjectSources = async (...asked) =>
    withWorks(await readProjectSources(...asked));
  // A list says when it was read, as the real ones do. An open page only believes those.
  w.services.readSources = async (agents, hints, used = [], resting) => {
    const found = withWorks(await readSources(agents, hints, used, resting));
    const readAt = new Date().toISOString();
    const states = (keys: string[]) =>
      new Map(keys.map((k) => [k.toLowerCase(), { readAt }]));
    return {
      ...found,
      states: {
        tasks: states(used.map(listKey)),
        code: states(used.map((p) => p.repository)),
      },
      taskLists: Object.fromEntries(
        used.map((p) => [listKey(p), found.tasks.map((t) => t.id)]),
      ),
    };
  };
  const botOf = (id: string, job: OwnJob, more: Partial<Bot> = {}): Bot => ({
    ...{ ...l.bot, id, kind: "own-job", job },
    name: id === reader ? "Reader" : id === writer ? "Writer" : "Other",
    instructions: job.skill ? "" : "Write what is missing.",
    ...more,
  });
  const save = (id: string, job: OwnJob, more?: Partial<Bot>) =>
    l.ok("bots", { type: "save", bots: [botOf(id, job, more)] });
  for (const [id, job] of Object.entries(jobs)) await save(id, job);
  const read = <T>(sql: string): T[] => {
    const db = new DatabaseSync(w.dbPath, { readOnly: true });
    const rows = db.prepare(sql).all();
    db.close();
    return rows.map(({ record, ...row }) => ({
      ...(JSON.parse(record as string) as T),
      ...row,
    }));
  };
  const choosers = () =>
    w.state.started.filter((s) => s.prompt.includes(ownPath));
  // Ducky reads no list by itself, so its bots see a new task in a project that is open.
  const { observe } = w;
  w.observe = async () => {
    const page = await w.get(`projects/${w.project.id}?now=1`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    return observe();
  };
  const o = {
    ...{ ...l, botOf, choosers, save },
    starts: () => read<OwnStart>("SELECT record FROM ownStarts ORDER BY rowid"),
    questions: () =>
      read<OwnQuestion>("SELECT record FROM ownQuestions ORDER BY rowid"),
    events: () =>
      read<SavedEvent>("SELECT id, at, record FROM projectEvents ORDER BY id"),
    works: () => read<Written>("SELECT record FROM writtenWorks"),
    // The agents of the bots themselves.
    launched: () => {
      const ids = o.starts().map((s) => s.id);
      return w.state.started.filter((s) => ids.includes(s.requestId));
    },
    shown: async (): Promise<ShownOwnBots> => (await w.read()).ownBots!,
    // What the last question says.
    facts(n = -1): ChooserFacts {
      const { prompt } = choosers().at(n)!;
      return JSON.parse(
        prompt.split("\n").find((line) => line.startsWith('{"now"'))!,
      ) as ChooserFacts;
    },
    tell: (body: unknown, n = -1) =>
      ask(w, body as object, keyOf(choosers().at(n)!.prompt), ownPath),
    // Each bot of the question starts on each of its subjects, except those in `no`.
    async answer(no: string[] = [], n = -1) {
      const { bots, events } = o.facts(n);
      const about = (on: string, ids: number[]) =>
        ids.filter((id) => {
          const event = events.find((e) => e.id === id)!;
          return (
            on === "project" ||
            on === "task:" + event.task ||
            on === "pull:" + event.pull
          );
        });
      const body: OwnAnswer = {
        starts: bots.flatMap((bot) =>
          no.includes(bot.id)
            ? []
            : bot.subjects.map((on) => ({
                ...{ bot: bot.id, on, why: "It fits." },
                events: about(on, bot.events),
              })),
        ),
        no: no.map((bot) => ({ bot, why: "It does not fit." })),
      };
      const answer = await o.tell(body, n);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      w.end(w.agent(choosers().at(n)!.requestId));
      return body;
    },
    // A new task, which Ducky sees at its next check.
    newTask(more: Partial<Task> = {}) {
      const id = w.addTask();
      l.tasks.set(id, {
        ...{ id, title: "Issue", url: "", digest: "first" },
        ...more,
      });
      Object.assign(w.tasks.at(-1)!, more);
      return id;
    },
    closeTask(id: string) {
      w.state.closed.push(id);
      l.tasks.get(id)!.completed = true;
    },
    // A pull request that the lists show, until it is merged.
    showPull(number: number, more: Partial<PR> = {}) {
      // GitHub says whose each one is, and the bots see only those of the owner.
      w.state.pull = pullOf(number, { mine: true, ...more });
      w.state.pullState = "OPEN";
      w.state.listed = true;
    },
    mergePull() {
      memory.commit(w.github, "merge");
      w.state.pullState = "MERGED";
    },
    own: (request: OwnBotsRequest) => w.post("own-bots", request),
    // The start of the bot, once Ducky did all that it can now.
    async last() {
      await l.look();
      return o.starts().at(-1)!;
    },
    // The agent of a bot that writes leaves a commit, and its pull request is merged.
    async merged(start: OwnStart, number = 90) {
      memory.commit(join(w.trees, start.id), "Work");
      w.end(w.agent(start.id));
      const branch = launchBranch(start.id);
      l.pulls.push({
        ...{ number, branch, title: "Its change", state: "OPEN" },
        base: "main",
      });
      await l.look();
      l.merge(l.pulls.at(-1)!);
      await l.look();
    },
  };
  // The first look at the project says nothing about what is there.
  await w.observe();
  return o;
}

export type OwnWorld = Awaited<ReturnType<typeof ownWorld>>;
