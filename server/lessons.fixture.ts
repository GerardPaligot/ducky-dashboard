// A project with an Assistant that learns from the reviews and from the owner.
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { lessonPath } from "../shared/lessons.ts";
import { type Thread } from "../shared/findings.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type LessonRequest } from "../shared/schema/lessons.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { openChoices } from "./storage/choices.ts";
import { thread, uuid, world, type World } from "./workflows.fixture.ts";

export const day = 24 * 60;

export const teacher = uuid(40);

// One comment of each pull request, whose ID is the number with 0 at the end.
export const idOf = (pull: number) => pull * 10;

export type Rule = Record<string, unknown>;

export const rule = (pulls: number[], more: Rule = {}): Rule => ({
  ...{ type: "add", how: "test", text: "Each date has a time zone." },
  ...{ file: "src/dates.test.ts", comments: pulls.map(idOf), ...more },
});

// A project with an Assistant, and this many merged pull requests, a minute apart. The
// reviewers found one problem in each, and it was fixed.
export async function start(
  t: TestContext,
  merged = 4,
  settings: Partial<Workflow> = {},
) {
  const w = await world(t, settings);
  const pulls: { number: number; mergedAt: string }[] = [];
  const threads = new Map<number, Thread[]>();
  const reads: number[] = [];
  const fixed = (id: number, more: Partial<Thread> = {}): Thread => ({
    ...thread(id),
    ...{ at: new Date().toISOString(), resolved: true, answered: true },
    ...{ robot: true, fix: "a".repeat(7), ...more },
  });
  const merge = (count: number) => {
    for (let i = 0; i < count; i++) {
      const number = 101 + pulls.length;
      w.pass(1);
      pulls.push({ number, mergedAt: new Date().toISOString() });
      threads.set(number, [fixed(idOf(number))]);
    }
  };
  const readFindings = w.services.readFindings;
  w.services.readMergedTimes = async () => {
    if (w.state.githubDown) throw Error("private");
    return pulls.toReversed();
  };
  w.services.readFindings = async (repository, number, ...rest) => {
    const own = threads.get(number);
    if (!own) return readFindings(repository, number, ...rest);
    reads.push(number);
    return { head: "", threads: own };
  };
  const bot: Bot = {
    ...{ id: teacher, sourceId: w.root, name: "Mole", picture: "cat" },
    ...{ kind: "assistant", comments: false, instructions: "Be kind." },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  };
  await w.post("bots", { type: "save", bots: [bot] });
  merge(merged);
  const send = (request: LessonRequest) => w.post("lessons", request);
  const learners = () =>
    w.state.started.filter((s) => s.prompt.includes(lessonPath));
  const key = (n = -1) =>
    /Bearer ([\w-]{43})"/.exec(learners().at(n)!.prompt)![1];
  const l = {
    ...{ w, bot, pulls, threads, reads, fixed, merge, send, learners, key },
    learn: () => send({ type: "learn", projectId: w.project.id }),
    async ask(body?: object, bearer = key(), path = lessonPath) {
      const response = await fetch(w.page().origin + path, {
        method: body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + bearer,
          ...(body && { "content-type": "application/json" }),
        },
        body: body && JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    // What the owner wrote to change the work of a bot, the oldest first.
    corrected(...said: string[]) {
      const store = openChoices(w.dbPath);
      const ids = said.map((text) => {
        w.pass(1);
        const id = `design:${crypto.randomUUID()}`;
        store.add([
          {
            ...{ id, projectId: w.project.id, at: new Date().toISOString() },
            ...{ kind: "design", asked: "Is it fine?", said: text },
            click: false,
          },
        ]);
        return id;
      });
      store.close();
      return ids;
    },
    never: (correction: string, on = true) =>
      send({ type: "never", projectId: w.project.id, correction, on }),
    // What the page of the project shows, which has all of it.
    all: async () =>
      (await w.get("projects/" + w.project.id)).body.lessons as NonNullable<
        Snapshot["lessons"]
      >,
    async last() {
      return (await l.all()).list.find((x) => x.projectId === w.project.id);
    },
    kind: async () => (await l.last())?.state.kind,
    // An agent learns this, and ends.
    async taught(rules: Rule[], more: object = {}) {
      assert.equal((await l.learn()).status, 200);
      const { status, body } = await l.ask({ rules, ...more });
      assert.equal(status, 200, JSON.stringify(body));
      w.end(w.agent(learners().at(-1)!.requestId));
      return (await l.last())!;
    },
    async problems(rules: Rule[], more: object = {}) {
      const { status, body } = await l.ask({ rules, ...more });
      assert.equal(status, 400, JSON.stringify(body));
      return (body.problems as { at: string; problem: string }[]).map(
        (p) => `${p.at}: ${p.problem}`,
      );
    },
    async decide(n: number, answer?: "accepted" | "refused", text?: string) {
      const { id, rules } = (await l.last())!;
      return send({
        ...{ type: "decide", id, rule: rules[n].id, answer, text },
      });
    },
    close: async () => send({ type: "close", id: (await l.last())!.id }),
    // What the form sends to write the accepted rules.
    async apply(more: Partial<LaunchRequest> = {}) {
      w.state.lessons = await l.all();
      const [{ id }] = w.state.lessons.list;
      return w.approved({ taskId: undefined, lessons: id, ...more });
    },
  };
  return l;
}

export const look = async (w: World, minutes = 1) => {
  w.pass(minutes);
  await w.observe();
};
