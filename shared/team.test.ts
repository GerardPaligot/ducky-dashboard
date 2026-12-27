import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Bot } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { teamId } from "./schema/team.ts";
import { author, type Workflow } from "./schema/workflows.ts";
import {
  conditionsOf,
  copyOf,
  firstChoice,
  isCopied,
  lostSteps,
  teamAt,
  versionOf,
  whatStarts,
} from "./team.ts";

type Places = Pick<Snapshot, "bots" | "limits" | "workflows">;

const [root, other] = ["/ducky-test/app", "/ducky-test/other"];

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

test("The version stays when only the order of the fields or another place changes", () => {
  const first = places();
  const version = versionOf(teamId, root, first);
  const turned = JSON.parse(JSON.stringify(first), (_, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value,
  );
  assert.notEqual(JSON.stringify(turned), JSON.stringify(first));
  assert.equal(versionOf(teamId, root, turned), version);
  const others = places();
  others.bots.push(bot("Fox", "tester", { sourceId: other }));
  others.bots.push(bot("Old", "tester", { deleted: true }));
  others.workflows!.saved.push({ ...workflow, sourceId: other });
  others.workflows!.merging = [{ sourceId: root, by: "lead", guarded: [] }];
  // Not how many agents work at the same time either.
  others.limits = {
    ...{ running: 9, account: 90 },
    projects: [
      { sourceId: root, reviewers: 4, running: 1 },
      { sourceId: other, reviewers: 1 },
    ],
  };
  assert.equal(versionOf(teamId, root, others), version);
});

test("The version changes with everything that a copy takes, in both places", () => {
  const change = (work: (value: ReturnType<typeof places>) => void) => {
    const value = places();
    work(value);
    return versionOf(teamId, root, value);
  };
  const saved = (more: Partial<Workflow>) =>
    change((p) => (p.workflows!.saved = [{ ...workflow, ...more }]));
  const first = (more: Partial<Bot>) =>
    change((p) => Object.assign(p.bots[0], more));
  const versions = [
    change(() => {}),
    ...[first({ name: "Bee" }), first({ instructions: "" })],
    ...[first({ picture: "dog" }), first({ comments: true })],
    first({ settings: { ...places().bots[0].settings, account: "second" } }),
    first({ deleted: true }),
    change((p) => p.bots.reverse()),
    change((p) => p.bots.push(bot("Fox", "tester"))),
    change((p) => p.bots.push(bot("Fox", "tester", { sourceId: teamId }))),
    change((p) => (p.limits!.projects[0].reviewers = 5)),
    change((p) => (p.workflows!.rules![0].lines = 21)),
    change((p) => p.workflows!.rules!.pop()),
    ...[saved({ on: false }), saved({ openPR: false }), saved({ fix: author })],
    ...[saved({ review: ["Dog", "Cat", "Rat"] }), saved({ ci: undefined })],
    ...[saved({ final: undefined }), saved({ conflicts: undefined })],
  ];
  assert.equal(new Set(versions).size, versions.length);
  for (const version of versions) assert.match(version, /^[a-z0-9]{1,32}$/);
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

test("Each step says which bot it loses", () => {
  const lost = (...left: string[]) => lostSteps(teamAt(root, places()), left);
  assert.deepEqual(lost(), []);
  assert.deepEqual(lost("Cat", "Dog"), [
    "“A pull request opens” loses Cat and Dog and keeps its other bots.",
  ]);
  assert.deepEqual(lost("Cat", "Dog", "Rat", "Bird"), [
    "“A pull request opens” loses Cat, Dog, and Rat, becomes empty and starts nothing.",
    "“A review has findings” loses Bird, becomes empty and starts nothing.",
  ]);
  assert.deepEqual(lost("Hen"), [
    "When CI failed, the bot that wrote the code gets the work back, and not Hen.",
  ]);
  // Without a final check, nobody asks for it.
  assert.deepEqual(lost("Hen", "Duck"), [
    "“Everything else ended” loses Duck, becomes empty and starts nothing.",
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

test("A copy takes neither a bot that is gone nor what the last update asks about the original", () => {
  const value = places();
  Object.assign(value.bots[4], { deleted: true });
  // It does not review any more.
  Object.assign(value.bots[2], { kind: "implementer", was: "tester" });
  Object.assign(value.bots[0], { alike: true });
  const { bots, whole } = copied(value);
  assert.deepEqual(whole!.workflow.review, ["new Cat"]);
  assert.deepEqual(
    whole!.rules.map((r) => r.botId),
    ["new Cat"],
  );
  assert.deepEqual(bots[0], {
    ...bot("new Bird", "implementer", { sourceId: teamId, name: "Bird" }),
  });
  assert.ok(bots.every((b) => !("was" in b) && !("alike" in b)));
});

test("A request is done when all its bots are there, also when one was deleted since", () => {
  const request = {
    to: teamId,
    bots: copied(places()).bots.map((b) => ({ ...b, from: b.id })),
  };
  const { bots } = copied(places());
  assert.equal(isCopied(request, bots), true);
  const [first, ...rest] = bots;
  assert.equal(isCopied(request, [{ ...first, deleted: true }, ...rest]), true);
  assert.equal(isCopied(request, rest), false);
  assert.equal(
    isCopied(request, [{ ...first, sourceId: other }, ...rest]),
    false,
  );
  assert.equal(isCopied(request), false);
});
