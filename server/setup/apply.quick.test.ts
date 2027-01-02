import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  app,
  first as unnamed,
  followed,
  id,
  named,
  names,
  steps,
} from "../../shared/follow.fixture.ts";
import { type SetupFile } from "../../shared/schema/setup-file.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { teamId } from "../../shared/schema/team.ts";
import { type Places } from "../../shared/team.ts";
import { planNow } from "./apply.ts";
import { firstJob } from "./bot-fields.ts";
import { fileOf, fileSettings } from "./file.ts";
import { invented, placeIn } from "./setup.fixture.ts";

const first = (): Places => ({
  ...unnamed(),
  teams: [{ id: teamId, name: "My team" }],
});

const account = (name: string) => ({ id: name, name, usable: true });

// What a tool would say, without a wait.
const learned = (accounts: string[]) => ({
  of: (key: string) =>
    key.includes("accounts") ? accounts.map(account) : undefined,
  learn: async () => {},
});

type Around = { places?: Places; accounts?: string[]; preferred?: string };

function plan(
  sourceId: string,
  file: SetupFile,
  { accounts = ["codex"], places = first(), preferred }: Around = {},
) {
  const { projects } = invented({ places });
  const ducky = invented({
    places,
    more: {
      projects: { ...projects, preferredAccount: () => preferred },
      services: { orchestrators: [{ id: "paseo" }, { id: "orca" }] },
    },
  });
  const ids = Object.fromEntries(
    file.bots.map(({ name }, i) => [name, id(100 + i)]),
  );
  const data = { bots: places.bots, projects: projects.list() };
  return planNow(
    ducky,
    { sourceId, file, ids, data: data as unknown as Snapshot },
    {
      learned: learned(accounts) as Parameters<typeof planNow>[2]["learned"],
      unusable: () => undefined,
    },
  );
}

const fromTeam = () => fileOf(placeIn(teamId));

const only = (more: object) =>
  ({
    ...fromTeam(),
    ...{ bots: [], settings: {} },
    ...more,
  }) as SetupFile;

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(run, { message });

test("Each setting of a file has one way to be applied", () => {
  for (const { edit, key, put } of fileSettings())
    assert.ok(!edit !== !put, key);
});

test("A project gets the bots and the workflow of a file, and keeps its other bots", () => {
  const places = first();
  places.bots!.find((b) => b.id === id(13))!.name = "reader";
  places.bots!.find((b) => b.id === id(13))!.settings.account = "second";
  const { after, shown } = plan(app, fromTeam(), { places });
  assert.deepEqual(names(after, app).sort(), [
    ...["Cat", "Judge", "Old writer", "Rat", "Reader", "Writer"],
  ]);
  const known = named(after, app, "Reader");
  assert.equal(known.id, id(13));
  assert.equal(known.settings.account, "second");
  assert.equal(named(after, app, "Writer").id, id(100));
  const { ci, final, on, review } = steps(after, app);
  assert.deepEqual(
    [ci, final, on, review],
    ["Writer", "Judge", true, ["Reader"]],
  );
  const lines = shown.lines.join("\n");
  assert.match(lines, /they stay: Old writer, Cat, Rat\./);
  assert.match(lines, /New bot Writer: Implementer; Paseo; Codex/);
  assert.match(lines, /Instructions of Writer.* --prompts shows them/);
  assert.equal(shown.prompts?.length, 2);
  // The other place does not change.
  assert.deepEqual(names(after, teamId), names(places, teamId));
  refuses(() => plan(app, fromTeam(), { places: after }), /already has this/);
});

test("Each new right has a warning", () => {
  const [writer, reader, judge] = fromTeam().bots;
  const old = { ...writer, name: "Cat" };
  const job = {
    ...{ on: "task", writes: true, asks: false },
    perDay: 5,
  } as const;
  const when = "When a task has no goal.";
  const own = {
    ...{ ...writer, name: "Gardener", kind: "own-job", instructions: "" },
    job: { ...job, when, skill: "garden" },
  } as const;
  const helper = { ...writer, name: "Helper", kind: "assistant" } as const;
  const { merges, shown } = plan(
    app,
    only({
      kind: "project",
      bots: [old, reader, judge, own, { ...helper, createsIssues: true }],
      settings: {
        ...{ "workflow.on": "on", "workflow.open-pr": "on" },
        ...{ "workflow.final": "Judge", "decide.merge": "lead" },
        ...{ "decide.answer": "lead", "decide.design": "lead" },
      },
    }),
  );
  assert.ok(merges);
  // The Chief of Staff follows this sentence, so the owner reads it.
  const lines = shown.lines.join("\n");
  assert.match(lines, /New bot Gardener: .*When it starts: When a task has/);
  assert.match(lines, /New bot Gardener: .*Skill of the project: garden/);
  assert.match(lines, /New bot Reader: .*What does it do\?: reviewer/);
  assert.doesNotMatch(lines, /New bot .*(none|→)/);
  const warnings = shown.warnings.join("\n");
  for (const wanted of [
    /Cat: Another kind/,
    /Reader: It then posts its reviews/,
    /Gardener: It can then change code/,
    /Gardener: .* without asking you/,
    /Helper: It can then create and edit issues/,
    /starts agents without a click/,
    /opens without a click/,
    /Ducky then merges/,
    /answers the blocked agents/,
    /approve a design/,
  ])
    assert.match(warnings, wanted);
});

test("Each changed value of a job is in the lines", () => {
  const places = first();
  const cat = places.bots!.find((b) => b.id === id(12))!;
  const job = { ...firstJob, when: "Each week." };
  Object.assign(cat, { kind: "own-job", instructions: "Count.", job });
  const [bot] = fileOf(placeIn(app, { places })).bots.filter(
    (b) => b.name === "Cat",
  );
  const next = { ...bot, job: { ...job, when: "Each day.", perDay: 9 } };
  const { shown } = plan(app, only({ bots: [next] }), { places });
  assert.equal(
    shown.lines[0],
    "Cat: When it starts: Each week. → Each day.; Starts in one day at most: 5 → 9",
  );
});

test("An absent field stays, and null takes a value away", () => {
  const places = first();
  const cat = places.bots!.find((b) => b.id === id(12))!;
  Object.assign(cat.settings, { model: "big", reasoning: "high" });
  const {
    model: _,
    reasoning: __,
    ...bot
  } = fileOf(placeIn(app, { places })).bots.find((b) => b.name === "Cat")!;
  const change = (more: object) =>
    named(
      plan(app, only({ bots: [{ ...bot, picture: "dog", ...more }] }), {
        places,
      }).after,
      ...([app, "Cat"] as const),
    ).settings;
  assert.equal(change({}).model, "big");
  assert.equal(change({ model: null, reasoning: null }).model, undefined);
  refuses(() => change({ model: null }), /of Cat|do not fit/);
  // A model is of its tool.
  const moved = change({ tool: "orca" });
  assert.deepEqual([moved.orchestrator, moved.model], ["orca", undefined]);
});

test("A new bot needs an account that Ducky can choose", () => {
  const [writer] = fromTeam().bots;
  const file = only({ bots: [{ ...writer, name: "New" }] });
  const accounts = ["first", "second"];
  const of = (sourceId: string, more: Around) =>
    named(plan(sourceId, file, more).after, sourceId, "New").settings.account;
  assert.equal(of(app, { accounts, preferred: "second" }), "second");
  assert.equal(of(teamId, { accounts: ["first"] }), "first");
  refuses(() => of(app, { accounts }), /ducky account default/);
  refuses(
    () => of(teamId, { accounts, preferred: "second" }),
    /A team has no default account/,
  );
});

test("A file that one rule refuses changes nothing", () => {
  const wrong = (settings: SetupFile["settings"], message: RegExp) =>
    refuses(() => plan(app, only({ kind: "project", settings })), message);
  wrong({ "workflow.final": "Juge" }, /There is no bot with the name Juge/);
  wrong({ "workflow.review": ["Cat", "Old writer"] }, /cannot be Old writer/);
  wrong({ "decide.merge": "lead" }, /no Chief of Staff/);
  wrong({ "decide.design": "lead" }, /no Chief of Staff/);
  wrong({ "review.chooses": "lead" }, /Chief of Staff/);
  wrong({ "limits.reviewers": "11" }, /Allowed: 1 to 10/);
  wrong({ "decide.never-merge": ["a\nb"] }, /Check this value/);
  const places = followed(first());
  refuses(
    () => plan(app, fromTeam(), { places }),
    /follows My team\. Apply the file to the team/,
  );
});

test("A team leaves out what only a project has, and says what its projects get", () => {
  const places = followed(first());
  const { after, shown } = plan(
    teamId,
    only({
      kind: "project",
      bots: [{ ...fromTeam().bots[1], instructions: "Look twice." }],
      settings: { "decide.merge": "lead", "limits.reviewers": "3" },
    }),
    { places },
  );
  const lines = shown.lines.join("\n");
  assert.match(lines, /Not for a team: /);
  assert.match(lines, /Reviewers for one task: 4 → 3/);
  assert.equal(named(after, app, "Reader").instructions, "Look twice.");
  assert.deepEqual(after.workflows.merging, places.workflows?.merging ?? []);
});
