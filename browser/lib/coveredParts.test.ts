import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { outcomeOf } from "../../shared/follow.ts";
import { firstStart } from "../../shared/follow-start.ts";
import { type Facts } from "../../shared/follow-sync.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type KindId } from "../../shared/schema/kinds.ts";
import { teamId, type TeamRequest } from "../../shared/schema/team.ts";
import { author, type Workflow } from "../../shared/schema/workflows.ts";
import { teamAt, type Places } from "../../shared/team.ts";
import { coveredBy } from "./coveredParts.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const bot = (
  n: number,
  name: string,
  kind: KindId,
  sourceId = teamId,
): Bot => ({
  ...{ id: id(n), name, kind, sourceId, picture: "cat", comments: true },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  instructions: "",
});

const [reader, sage, trimmer, scribe, second] = [
  bot(1, "Reader", "reviewer"),
  bot(2, "Sage", "architect"),
  bot(3, "Trimmer", "simplifier"),
  bot(4, "Scribe", "documenter"),
  bot(5, "Second", "reviewer"),
];
const bots = [reader, sage, trimmer, scribe, second];

const workflow = (...review: Bot[]): Workflow => ({
  ...{ sourceId: teamId, on: true, openPR: true, fix: author },
  review: review.map((b) => b.id),
});

test("The line names the bots whose part the Architect also reviews", () => {
  const both = coveredBy(
    workflow(second, trimmer, sage, scribe, reader),
    bots,
  )!;
  assert.equal(
    both.text,
    "Sage now also reviews simplicity and documentation.",
  );
  assert.equal(both.button, "Take Trimmer and Scribe out of the reviews");
  // The others keep their order.
  assert.deepEqual(both.left, [second.id, sage.id, reader.id]);
  const one = coveredBy(workflow(sage, scribe), bots)!;
  assert.equal(one.text, "Sage now also reviews documentation.");
  assert.equal(one.button, "Take Scribe out of the reviews");
  assert.deepEqual(one.left, [sage.id]);
});

test("Nothing is said without an Architect, or without a bot that it covers", () => {
  for (const review of [
    [],
    [reader],
    [reader, trimmer, scribe],
    [reader, sage],
  ])
    assert.equal(coveredBy(workflow(...review), bots), undefined);
  assert.equal(coveredBy(workflow(sage, trimmer), undefined), undefined);
});

test("The click in My team also changes the projects that follow it", () => {
  const app = "/ducky-test/app";
  const facts: Facts = {
    isHere: () => true,
    nameOf: () => "app",
    repositoryOf: () => "example/app",
    unusable: () => undefined,
  };
  const change = (request: TeamRequest, places: Places) => {
    const outcome = outcomeOf(request, places, facts);
    assert.ok(!("problem" in outcome), JSON.stringify(outcome));
    return outcome.after;
  };
  const start: Places = {
    bots,
    workflows: { saved: [workflow(reader, sage, trimmer, scribe)] },
  } as Places;
  const places = change(
    {
      type: "follow",
      team: teamId,
      projects: [firstStart(app, teamId, start)],
    },
    start,
  );
  const reviewers = (sourceId: string) => {
    const { bots = [], workflow } = teamAt(sourceId, now);
    return workflow!.review!.map((id) => bots.find((b) => b.id === id)!.name);
  };
  let now = places;
  assert.deepEqual(reviewers(app), ["Reader", "Sage", "Trimmer", "Scribe"]);
  const saved = teamAt(teamId, places).workflow!;
  const { left } = coveredBy(saved, bots)!;
  now = change(
    {
      type: "all",
      edit: {
        on: "workflow",
        request: { type: "save", workflow: { ...saved, review: left } },
      },
    },
    places,
  );
  for (const place of [teamId, app])
    assert.deepEqual(reviewers(place), ["Reader", "Sage"]);
});
