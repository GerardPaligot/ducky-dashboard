import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type Outcome } from "../shared/schema/confirmations.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { promptsOf } from "../shared/start-prompts.ts";
import { stable } from "../shared/team.ts";
import { NotStarted } from "./refusal.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { outsideIn, written } from "./outside.fixture.ts";
import { studio } from "./designs.fixture.ts";
import { onGitHub, uuid, world, type World } from "./workflows.fixture.ts";

// The record of a code, with the request that it sends.
function recordOf(w: Pick<World, "dbPath">, code: string) {
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const row = db
    .prepare("SELECT record FROM confirmations WHERE code=?")
    .get(code) as { record: string };
  db.close();
  return JSON.parse(row.record) as { path: string; request: object };
}

// The form always says whether its agent reads the related tasks.
const usual = { includeRelated: false };

// The same text with each random ID as the number of its first place.
function withoutIds(value: unknown, kept: string[]) {
  const ids = new Map<string, string>();
  return JSON.parse(
    stable(JSON.parse(JSON.stringify(value))).replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      (id) => {
        if (kept.includes(id) || id.startsWith("00000000-")) return id;
        if (!ids.has(id)) ids.set(id, `<${ids.size + 1}>`);
        return ids.get(id)!;
      },
    ),
  );
}

function commands(w: Pick<World, "dbPath" | "post" | "project">) {
  const send = async (path: string, input: object, code?: string) =>
    (
      await w.post("confirmations/" + path, {
        ...{ action: "start", projectId: w.project.id, input, code },
      })
    ).body as Outcome;
  return {
    same(found: { path: string; request: object }, path: string, form: object) {
      assert.equal(found.path, path);
      const kept = [w.project.id];
      assert.deepEqual(withoutIds(found.request, kept), withoutIds(form, kept));
    },
    async propose(input: object) {
      const asked = await send("propose", input);
      if (asked.state !== "shown") assert.fail(JSON.stringify(asked));
      return { ...asked, ...recordOf(w, asked.code) };
    },
    confirm: (input: object, code: string) => send("confirm", input, code),
  };
}

test("ducky start sends what the form of the page sends for the same choices", async (t) => {
  const s = await studio(t);
  const { propose, same } = commands(s);
  const bot = s.bots[0].name;
  // A task, with the usual bot of the project that the owner names.
  const plain = await propose({ task: "1", bot });
  const form = s.approved(usual);
  same(plain, "/api/launch", form);
  // The owner reads the prompts of the page.
  assert.deepEqual(
    plain.shown.prompts!.map((p) => p.name),
    promptsOf(form.prompt, 1e6, form.workflow, s.bots).map((p) => p.name),
  );
  assert.equal(plain.shown.prompts![0].text, form.prompt);

  // Without its only reviewer.
  const alone = await propose({ task: "#1", bot, without: ["Bot 2"] });
  same(alone, "/api/launch", s.approved(usual, []));

  // With something to know, and another computer setup.
  s.state.otherAccounts = ["second"];
  s.state.models = [
    { id: "big", model: "Big One", thinkingOptionIds: ["low", "high"] },
  ];
  const setup = { account: "second@example.com", model: "big one" };
  const other = await propose({
    ...{ task: "example/app#1", bot, ...setup, reasoning: "HIGH" },
    note: "Keep the old name.",
  });
  same(
    other,
    "/api/launch",
    s.approved({
      ...{ ...usual, account: "second", model: "big", reasoning: "high" },
      instructions: "Keep the old name.",
    }),
  );

  // A design first. What the owner says goes to its designer.
  const drawn = await propose({
    ...{ task: "1", bot, design: "bot 7", note: "No new table." },
  });
  const { request, build } = s.form(
    { ...usual, instructions: "No new table." },
    usual,
  );
  same(drawn, "/api/designs", { type: "start", request, build });
  assert.deepEqual(
    drawn.shown.prompts!.slice(0, 2).map((p) => p.text),
    [request.prompt, build.prompt],
  );

  // For later.
  const later = await propose({ task: "1", bot, after: "2" });
  same(later, "/api/plans", {
    ...{ type: "create", request: s.approved(usual) },
    condition: { type: "task", id: "example/app#2" },
  });
  assert.equal(s.state.started.length, 0, "Nothing started for a look");

  // Somebody who works there now matters only for later, when Ducky asks.
  await s.launch();
  const note =
    /already works on this task.*Ducky asks you again when it is time to start/;
  const busy = await propose({ task: "1", bot, after: "2" });
  assert.match(busy.shown.warnings.join(), note);
});

test("ducky start takes the work of a pull request", async (t) => {
  const w = await world(t, {}, "orca");
  const { confirm, propose, same } = commands(w);
  const first = await w.launch({ ...w.approved(), workflow: undefined });
  w.write(first);
  w.openPull(first);
  w.state.listed = true;
  w.services.readProjectPulls = async () => [structuredClone(w.state.pull!)];
  await w.restart();
  const pull = {
    ...{ ...usual, taskId: undefined, prNumber: 7 },
    revision: w.state.pull!.headRefOid,
  };
  const fields = (use: LaunchRequest["profile"], n: number) => ({
    ...{ ...pull, profile: use },
    bot: { id: uuid(n), instructions: "Be brief." },
  });
  const writer = w.agent(first.requestId);
  const worktreeId = w.state.workspaces.at(-1)!.path;
  const sends = async (
    input: object,
    form: Partial<LaunchRequest>,
    without: (keyof LaunchRequest)[] = [],
  ) => {
    const asked = await propose(input);
    const launch: Partial<ApprovedLaunch> = w.approved(form);
    // Nobody continues the work on a pull request that is there.
    delete launch.workflow;
    same(asked, "/api/launch", launch);
    return asked;
  };

  const review = { pull: 7, bot: "Bot 2", use: "Review the change" };
  const comments = { account: "sample-owner", audience: "public" } as const;
  const asked = await sends(review, {
    ...{ ...fields("reviewer", 2), worktreeId, comments },
  });
  assert.match(asked.shown.warnings.join(), /do not message the other agents/);

  // The agent that wrote it solves its conflicts, until the owner names a bot.
  const solve = { pull: 7, use: "conflict-fixer" };
  const solved = await sends(solve, {
    ...{ ...pull, profile: "conflict-fixer", existingAgentId: writer },
    ...{ bot: undefined, account: undefined },
  });
  assert.match(solved.shown.warnings.join(), /^Orca also uses this account/);
  await sends(
    { ...solve, bot: "Bot 4" },
    { ...fields("conflict-fixer", 4), worktreeId },
  );

  // The checks of a start accept what was shown.
  const ended = await confirm(review, asked.code);
  assert.equal(ended.state, "done", JSON.stringify(ended));
  assert.equal(w.state.started.length, 2);
});

test("Ducky saves the text of an idea only with the code, just before its agent", async (t) => {
  // These read the text that Ducky saves, as the real ones do.
  const { followWritten, readTaskDetail, readTaskState, writtenTasks } =
    sourcesOf(async () => {
      throw Error("private");
    });
  const w = await world(t, {}, "paseo", {
    ...onGitHub,
    reads: { followWritten, readTaskDetail, readTaskState, writtenTasks },
  });
  const thinker = {
    ...w.bots[0],
    id: uuid(8),
    name: "Bot 8",
    kind: "challenger",
  };
  const hired = await w.post("bots", { type: "save", bots: [thinker] });
  assert.equal(hired.status, 200, JSON.stringify(hired.body));
  const { confirm, propose } = commands(w);
  const idea = { idea: "Cache the list\nIt is slow with many notes." };
  const saved = () => {
    const db = new DatabaseSync(w.dbPath, { readOnly: true });
    const rows = db.prepare("SELECT record FROM writtenWorks").all();
    db.close();
    return rows.length;
  };
  const lost = await propose(idea);
  assert.equal(saved(), 0);
  // The agent does not start, and the next try uses the text that is saved.
  const { answer } = w.state;
  w.state.answer = () => Promise.reject(new NotStarted("Nothing came."));
  const ended = await confirm(idea, lost.code);
  assert.ok(ended.state === "refused", JSON.stringify(ended));
  assert.match(ended.says, /Ducky saved your text/);
  assert.equal(saved(), 1);
  w.state.answer = answer;
  const thought = await propose(idea);
  const started = await confirm(idea, thought.code);
  assert.equal(saved(), 1);
  assert.ok(started.state === "done", JSON.stringify(started));
  assert.deepEqual(
    w.state.started.map(({ taskId }) => taskId),
    [started.ids.task, started.ids.task],
  );
});

test("ducky start warns about an account over its limit, as the form does", async (t) => {
  const w = await world(t);
  const at = new Date().toISOString();
  const windows = [{ kind: "week" as const, used: 97 }];
  w.state.quotas.paseo = [{ provider: "codex", account: "codex", at, windows }];
  // Ducky asks for these numbers at most once a minute.
  await w.restart();
  // The record of the code leaves it out, because it changes alone.
  const { body } = await w.post("confirmations/propose", {
    ...{ action: "start", projectId: w.project.id },
    input: { task: "1", bot: "Bot 1" },
  });
  const asked = body as Outcome;
  assert.ok(asked.state === "shown", JSON.stringify(asked));
  assert.match(
    asked.shown.warnings.join(),
    /used 97% of its limit for the week, .*The agent can stop before/,
  );
});

test("A text that Ducky gives to the agent is shown, and a change of it needs a new code", async (t) => {
  const w = await world(t);
  const texts = outsideIn(w);
  const given = (body: string) =>
    written({ body, standing: "team", given: true });
  texts.all = given("Show a map.");
  const { confirm, propose } = commands(w);
  const input = { task: "1", bot: "Bot 1" };
  const first = await propose(input);
  assert.ok(first.shown.lines.includes("Text of example/app#1: Show a map."));
  assert.match(first.shown.prompts!.at(-1)!.text, /> Show a map\./);
  texts.all = given("Show a list.");
  const changed = await confirm(input, first.code);
  assert.ok(changed.state === "changed", JSON.stringify(changed));
  assert.ok(
    changed.shown.lines.includes("Text of example/app#1: Show a list."),
  );
  assert.equal(w.state.started.length, 0);
  assert.equal((await confirm(input, changed.code)).state, "done");
  assert.match(w.state.started[0].prompt, /> Show a list\./);
});
