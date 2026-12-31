import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixesPath, reviewPath } from "../shared/local.ts";
import { publishPrompt } from "../shared/publish.ts";
import {
  type LocalFinding,
  type SentFixes,
  type SentReview,
  type TaskReview,
} from "../shared/schema/local.ts";
import { kindFor } from "../shared/schema/kinds.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { automatic, uuid, world, type World } from "./workflows.fixture.ts";

type Found = SentReview["findings"][number];

export const proof: NonNullable<Found["proof"]> = {
  ...{ way: "code", how: "Read the loop with an empty list." },
  result: "It returns nothing, so the page stays blank.",
};

// What a reviewer found, in short. A bug, unless it says something else.
export const found = (text: string, more: Partial<Found> = {}): Found => ({
  ...{ file: "src/app.ts", line: 3, type: "fix", text, kind: "bug" },
  ...((more.kind ?? "bug") === "bug" && !more.secret && { proof }),
  ...more,
});

export const setPlace = async (w: Pick<World, "post" | "root">, place = {}) => {
  const request = { type: "place", sourceId: w.root, in: "ducky" };
  const { status, body } = await w.post("workflows", {
    ...{ ...request, summary: true },
    ...place,
  });
  assert.equal(status, 200, JSON.stringify(body));
};

// What the agents of a task do, and what the owner does with its findings.
export function follow<W extends World>(w: W, id: string) {
  const path = join(w.trees, id);
  const author = w.agent(id);
  // The author leaves this file, without a commit.
  const change = (file = "src/app.ts", text: string = crypto.randomUUID()) => {
    mkdirSync(dirname(join(path, file)), { recursive: true });
    writeFileSync(join(path, file), text);
  };
  // Whoever works there commits everything.
  const commit = (message = "Work") => {
    memory.add(path);
    return memory.commit(path, message);
  };
  // The last answer of the author, at the end of its turn.
  const says = (text: string) => {
    w.state.answers[author] = text;
    w.end(author);
  };
  const run = () => w.run(id);
  // The key of a reviewer. One that starts again gets another launch.
  const reviewKey = async (place = 0) => {
    const { requestId } = (await run()).steps.filter((s) => s.id === "review")[
      place
    ];
    return keyOf(
      w.state.started.findLast((s) => s.requestId === requestId)!.prompt,
    );
  };
  // The key of the last message about the findings, for the author or for a bot.
  const fixKey = () => {
    const last = (list: { prompt: string }[]) =>
      list.findLast((s) => s.prompt.includes(fixesPath));
    return keyOf((last(w.state.sent) ?? last(w.state.started))!.prompt);
  };
  // What a reviewer sends to Ducky.
  const sends = async (findings: Found[], key?: string, note?: string) =>
    ask(w, { findings, note }, key ?? (await reviewKey()), reviewPath);
  const answers = (answers: SentFixes["answers"], key = fixKey()) =>
    ask(w, { answers }, key, fixesPath);
  // What the page shows about the findings.
  const panel = async (): Promise<TaskReview> => {
    const path = `workflows/${id}/findings`;
    const { body, status } = await w.get(path);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  const findings = async () => (await panel()).findings;
  return Object.assign(w, {
    ...{ path, author, change, commit, says },
    ...{ reviewKey, fixKey, sends, answers, panel, findings },
    // The run of this task, as the page gets it.
    task: run,
    reads: async (key?: string, path = reviewPath) =>
      ask(w, undefined, key ?? (await reviewKey()), path),
    // The author ends the first turn with work that nobody committed.
    async writes() {
      change();
      w.end(author);
      await w.observe();
    },
    // The author commits, as Ducky asked, and says which commit it is.
    async commits() {
      const last = commit();
      says(`All checks pass.\n\nReady for review: ${last}`);
      await w.observe();
      return last;
    },
    // A reviewer sends that, and ends.
    async reviews(findings: Found[] = [], place = 0) {
      const { body, status } = await sends(findings, await reviewKey(place));
      assert.equal(status, 200, JSON.stringify(body));
      const step = (await run()).steps.filter((s) => s.id === "review")[place];
      w.end(w.agent(step.requestId!));
    },
    // Whoever fixes the findings answers them, all as fixed with one commit, or with these
    // reasons for the texts that it refuses, and ends.
    async fixes(refused: Record<string, string> = {}, fixer = author) {
      const asked = await ask(w, undefined, fixKey(), fixesPath);
      change();
      const last = commit("Fix the findings");
      const { body, status } = await answers(
        asked.body.findings.map((f: LocalFinding) => {
          const reason = refused[f.text!];
          return reason
            ? { id: f.id, answer: "refused", reason }
            : { id: f.id, answer: "fixed", commit: last };
        }),
      );
      assert.equal(status, 200, JSON.stringify(body));
      w.end(fixer);
      return last;
    },
    // What the owner does with the findings that have no answer.
    async goOn(type: "resend" | "anyway") {
      const { local } = await run();
      return w.post("workflows", { type, id, send: local!.sends.at(-1) });
    },
    // The owner clicks Open PR on the agent that has the work. The answer is what it got.
    async asksToOpen() {
      const { agents } = await w.read();
      const { id, unsent, updatedAt } = agents.find((a) => a.unsent)!;
      const prompt = publishPrompt(unsent!, false);
      const { body, status } = await w.post("publish", {
        ...{ requestId: crypto.randomUUID(), agentId: id, updatedAt },
        ...{ draft: false, prompt },
      });
      assert.equal(status, 200, JSON.stringify(body));
      return prompt;
    },
    // The author opens the pull request.
    async opens(more: Parameters<World["openPull"]>[1] = {}) {
      w.openPull({ requestId: id } as ApprovedLaunch, {
        conflicts: false,
        ...more,
      });
      w.end(author);
      await w.observe();
    },
  });
}

// A project whose bots review in Ducky, with a task that starts.
export async function local(
  t: TestContext,
  {
    prepare,
    settings,
    summary = true,
    tool,
  }: {
    // Runs before the task starts.
    prepare?: (w: World) => unknown;
    settings?: Partial<Workflow>;
    summary?: boolean;
    tool?: "paseo" | "orca";
  } = {},
) {
  const w = await world(t, { ...automatic, ...settings }, tool);
  await setPlace(w, { summary });
  w.state.inDucky = { summary };
  await prepare?.(w);
  const request = await w.launch();
  const { review: reviewers = [] } = request.workflow!;
  return Object.assign(follow(w, request.requestId), { request, reviewers });
}

export type Local = Awaited<ReturnType<typeof local>>;

export type Given = NonNullable<Parameters<typeof local>[1]>;

// These bots run the product, so each one gets a folder of its own.
export const testers =
  (...ids: string[]) =>
  async (w: Pick<World, "bots" | "post">) => {
    for (const bot of w.bots)
      if (ids.includes(bot.id)) bot.kind = kindFor("tester");
    const { status } = await w.post("bots", { type: "save", bots: w.bots });
    assert.equal(status, 200);
  };

// The first reviewer works in the folder of the author, and the second one is slow.
export const slow = (more: Given = {}): Given => ({
  ...more,
  settings: { review: [uuid(2), uuid(5)], ...more.settings },
  async prepare(w) {
    await testers(uuid(5))(w);
    await more.prepare?.(w);
  },
});

// The second reviewer does not read a change this small, unless the owner starts it.
export const skipping: Parameters<typeof local>[1] = {
  settings: { review: [uuid(2), uuid(5)] },
  prepare: (w) => skip(w),
};

export const skip = (w: Pick<World, "post" | "root">) =>
  w.post("workflows", {
    ...{ type: "rule", sourceId: w.root, botId: uuid(5) },
    rule: { lines: 500 },
  });

// The only reviewer is an Architect, which reviews each of its parts.
export const withArchitect: Parameters<typeof local>[1] = {
  async prepare(w) {
    const id = uuid(12);
    const bot = {
      ...{ ...w.bots[1], id, name: "Architect", kind: "architect" as const },
    };
    w.bots.push(bot);
    await w.post("bots", { type: "save", bots: [bot] });
    w.workflow.review = [id];
    const { body, status } = await w.post("workflows", {
      ...{ type: "save", workflow: w.workflow },
    });
    assert.equal(status, 200, JSON.stringify(body));
  },
};

// Until the reviewers work on a commit.
export async function inReview(...given: Parameters<typeof local>) {
  const l = await local(...given);
  await l.writes();
  await l.commits();
  assert.equal(await l.at(), "waiting review", JSON.stringify(await l.task()));
  return l;
}

// Until the author got these findings.
export async function inFix(
  t: TestContext,
  findings = [found("The list is empty.")],
  ...given: [Parameters<typeof local>[1]?]
) {
  const l = await inReview(t, ...given);
  await l.reviews(findings);
  await l.observe();
  assert.equal(await l.at(), "waiting fix", JSON.stringify(await l.task()));
  return l;
}
