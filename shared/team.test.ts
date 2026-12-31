import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Bot } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { teamId } from "./schema/team.ts";
import { author, type Workflow } from "./schema/workflows.ts";
import { folderRepository } from "../services/none/index.ts";
import {
  conditionsOf,
  copyOf,
  fingerprint,
  firstChoice,
  proposedTeam,
  lostSteps,
  pairs,
  teamAt,
  whatStarts,
} from "./team.ts";

type Places = Pick<Snapshot, "bots" | "limits" | "teams" | "workflows">;

const root = "/ducky-test/app";

const bot = (id: string, kind: KindId, more: Partial<Bot> = {}): Bot => ({
  ...{ id, name: id, kind, sourceId: root, picture: "cat", comments: false },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...{ instructions: "Be brief.", ...more },
});

const workflow: Workflow = {
  ...{ sourceId: root, on: true, openPR: true, review: ["Cat", "Dog", "Rat"] },
  ...{ fix: "Bird", final: "Duck", ci: "Hen", conflicts: author },
};

const places = (): Places & { bots: Bot[] } => ({
  bots: [
    bot("Bird", "implementer"),
    bot("Hen", "implementer"),
    // The order of the workflow counts, and not this one.
    bot("Rat", "tester"),
    bot("Cat", "simplifier"),
    bot("Dog", "reviewer"),
    bot("Duck", "chief"),
  ],
  limits: {
    ...{ running: 3, account: 90 },
    projects: [{ sourceId: root, reviewers: 4 }],
  },
  workflows: {
    saved: [workflow],
    runs: [],
    rules: ["Cat", "Dog", "Rat"].map((botId) => ({
      ...{ sourceId: root, botId, lines: 20 },
    })),
  },
});

test("A new project starts with My team only when its repository is surely of the owner", () => {
  const mine = { account: "Sample-Owner" };
  const start = (repository: string, commenter?: typeof mine) =>
    firstChoice(repository, commenter);
  assert.deepEqual(start("sample-owner/app", mine), {
    ...{ start: true },
    reason: "This repository belongs to your GitHub account.",
  });
  // Someone else, and an organization.
  for (const owner of ["someone", "sample-owner-org"])
    assert.deepEqual(start(owner + "/sample-owner", mine), {
      ...{ start: false },
      reason: `This repository belongs to ${owner}, and not to your GitHub account.`,
    });
  assert.deepEqual(start("sample-owner/app"), {
    ...{ start: false },
    reason: "Ducky could not check whose repository this is.",
  });
});

test("A new project starts with the team that its owner chose last, and else rarely with one", () => {
  const work = "team-00000000-0000-4000-8000-000000000001";
  const mine = { account: "Sample-Owner" };
  const both: Pick<Places, "bots" | "teams"> = {
    bots: [teamId, work].map((sourceId) => ({
      ...{ ...bot("Rat", "tester"), id: sourceId, sourceId },
    })),
    teams: [
      { id: teamId, name: "Home" },
      { id: work, name: "Work", owners: ["some-company"] },
    ],
  };
  const start = (
    repository: string,
    places = both,
    commenter?: typeof mine,
  ) => {
    const { team, reason } = proposedTeam(repository, places, commenter);
    return [team?.name, reason];
  };
  assert.deepEqual(start("Some-Company/app"), [
    ...["Work", "You chose Work last for a repository of Some-Company."],
  ]);
  // With several teams, the account of the owner says nothing.
  assert.deepEqual(start("sample-owner/app", both, mine), [
    ...[undefined, "You chose no team for a repository of sample-owner yet."],
  ]);
  // A team without bots cannot be chosen, so there is only one.
  const one = { ...both, bots: both.bots!.slice(0, 1) };
  assert.equal(start("sample-owner/app", one, mine)[0], "Home");
  assert.equal(start("sample-owner/app", one)[0], undefined);
  assert.equal(start("some-company/app", one, mine)[0], undefined);
  assert.equal(
    start(folderRepository("/ducky-test/app"), one, mine)[0],
    undefined,
  );
});

test("A fingerprint changes with the content, and not with the order of the fields", () => {
  const first = places();
  const version = fingerprint(first);
  const turned = JSON.parse(JSON.stringify(first), (_, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value,
  );
  assert.notEqual(JSON.stringify(turned), JSON.stringify(first));
  assert.equal(fingerprint(turned), version);
  first.bots.reverse();
  assert.notEqual(fingerprint(first), version);
  assert.match(version, /^[a-z0-9]{1,32}$/);
});

test("The line says what the workflow starts by itself", () => {
  const says = (more: Partial<Workflow>) =>
    whatStarts({ ...workflow, ...more }, [
      bot("Cat", "reviewer", { comments: true }),
      ...["Dog", "Rat"].map((id) => bot(id, "reviewer")),
    ]);
  assert.equal(
    says({}),
    "After you start a bot, the workflow opens the pull request, starts 3 reviews, asks for the fix of the findings, starts a final check, and asks for the fix of conflicts by itself. You merge.",
  );
  assert.equal(
    says({
      ...{ openPR: false, review: ["Dog"], fix: undefined },
      ...{ final: undefined, conflicts: undefined },
    }),
    "After you start a bot, the workflow starts 1 review by itself. You merge.",
  );
  assert.equal(
    says({ on: false }),
    "The workflow is off, so nothing starts by itself.",
  );
  // These two do not post, so no fix step comes after them.
  assert.equal(
    says({
      ...{ review: ["Dog", "Rat"], final: undefined, conflicts: undefined },
    }),
    "After you start a bot, the workflow opens the pull request and starts 2 reviews by itself. You merge.",
  );
  // Without a review, nobody has findings to fix.
  assert.equal(
    says({
      ...{ openPR: false, review: undefined, fix: author },
      ...{ final: undefined, conflicts: undefined },
    }),
    "The workflow is empty, so nothing starts by itself.",
  );
});

test("Without a code service, the line says that the work stays on this Mac", () => {
  const says = (more: Partial<Workflow> = {}) =>
    whatStarts({ ...workflow, ...more }, [bot("Dog", "reviewer")], true);
  assert.equal(
    says({ review: ["Dog"] }),
    "After you start a bot, the workflow starts 1 review, asks for the fix of the findings, and starts a final check by itself. The work stays on this Mac, and you merge.",
  );
  assert.equal(
    says({ on: false }),
    "The workflow is off, so nothing starts by itself.",
  );
});

test("Each step says which bot it loses", () => {
  const lost = (...left: string[]) => lostSteps(teamAt(root, places()), left);
  const here = (...left: string[]) =>
    lostSteps(teamAt(root, places()), left, true);
  assert.deepEqual(lost(), []);
  assert.deepEqual(lost("Cat", "Dog"), [
    "“Review” loses Cat and Dog and keeps its other bots.",
  ]);
  assert.deepEqual(lost("Cat", "Dog", "Rat", "Bird"), [
    "“Review” loses Cat, Dog, and Rat, becomes empty and starts nothing.",
    "“Findings” loses Bird, becomes empty and starts nothing.",
  ]);
  assert.deepEqual(lost("Hen"), [
    "When CI failed, the bot that wrote the code gets the work back, and not Hen.",
  ]);
  // Without a code service, there is no pull request and no CI.
  assert.deepEqual(here("Cat", "Dog"), [
    "“Review” loses Cat and Dog and keeps its other bots.",
  ]);
  assert.deepEqual(here("Hen"), []);
  // Without a final check, nobody asks for it.
  assert.deepEqual(lost("Hen", "Duck"), [
    "“Final check” loses Duck, becomes empty and starts nothing.",
  ]);
});

const copied = (value: Places, ...left: string[]) =>
  copyOf(
    {
      ...{ from: root, to: teamId },
      bots: teamAt(root, value)
        .bots.filter((b) => !left.includes(b.id))
        .map(({ id, instructions, name, settings }) => ({
          ...{ from: id, id: "new " + id, instructions, name, settings },
        })),
    },
    value,
  );

test("The summary shows the condition of each reviewer, but not for the one that always reviews", () => {
  const names = (...left: string[]) =>
    conditionsOf(copied(places(), ...left)).map(({ bot, rule }) => [
      ...[bot.name, rule.botId, rule.lines],
    ]);
  // The Reviewer always reviews. Without one, it is the first bot.
  assert.deepEqual(names(), [
    ["Cat", "new Cat", 20],
    ["Rat", "new Rat", 20],
  ]);
  assert.deepEqual(names("Dog"), [["Rat", "new Rat", 20]]);
  const several = places();
  several.workflows!.rules = [];
  assert.deepEqual(conditionsOf(copied(several)), []);
});

test("A bot is paired with the one that has the other first name of its kind", () => {
  const tester = (name: string) => bot(name, "tester");
  const [night, second, first] = ["Night tester", "Tester 2", "Tester"].map(
    tester,
  );
  const found = pairs(
    [tester("Breaker"), tester("Breaker 2")],
    [night, second, first],
  );
  assert.deepEqual(
    [...found],
    [
      ["Breaker", "Tester"],
      ["Breaker 2", "Tester 2"],
    ],
  );
  // Another bot had the name Breaker, so the numbers are not the same.
  assert.deepEqual(
    [...pairs([tester("Breaker 3"), tester("Breaker 2")], [first, second])],
    [
      ["Breaker 2", "Tester"],
      ["Breaker 3", "Tester 2"],
    ],
  );
  // With one bot less, the number says which one is missing.
  assert.deepEqual(
    [...pairs([tester("Breaker 2")], [first, second])],
    [["Breaker 2", "Tester 2"]],
  );
  // Without one, any bot of the kind will do.
  assert.deepEqual(
    [...pairs([tester("Breaker")], [night])],
    [["Breaker", "Night tester"]],
  );
  // Two names of the owner are not the same name.
  assert.deepEqual(
    [...pairs([tester("Breaker"), tester("Mine")], [night])],
    [["Breaker", "Night tester"]],
  );
});

test("A copy takes neither a bot that is gone nor what the last update asks about the original", () => {
  const value = places();
  Object.assign(value.bots[4], { deleted: true });
  // It does not review any more.
  Object.assign(value.bots[2], { kind: "implementer", was: "tester" });
  Object.assign(value.bots[0], { alike: true });
  const { bots, rules, workflow } = copied(value);
  assert.deepEqual(workflow.review, ["new Cat"]);
  assert.deepEqual(
    rules.map((r) => r.botId),
    // Its rule waits for it.
    ["new Cat", "new Rat"],
  );
  assert.deepEqual(bots[0], {
    ...bot("new Bird", "implementer", { sourceId: teamId, name: "Bird" }),
  });
  assert.ok(bots.every((b) => !("was" in b) && !("alike" in b)));
});
