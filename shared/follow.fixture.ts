// Places with teams, and what a request does to them.
import assert from "node:assert/strict";
import { botsOf } from "./bots.ts";
import { outcomeOf, type Outcome } from "./follow.ts";
import { firstStart } from "./follow-start.ts";
import { type Facts } from "./follow-sync.ts";
import { type Bot } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";
import {
  teamId,
  type TeamEdit,
  type TeamRef,
  type TeamRequest,
} from "./schema/team.ts";
import { author, type Workflow } from "./schema/workflows.ts";
import { teamAt, withWork, type Places } from "./team.ts";

export const [app, site, far] = ["/ducky-test/app", "/ducky-test/site", "/far"];

export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const bot = (
  n: number,
  sourceId: string,
  name: string,
  kind: KindId,
  more: Partial<Bot> = {},
): Bot => ({
  ...{ id: id(n), name, kind, sourceId, picture: "cat", comments: false },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...{ instructions: "Be brief.", ...more },
});

export const facts: Facts = {
  isHere: (sourceId) => sourceId !== far,
  nameOf: (sourceId) => sourceId.split("/").at(-1)!,
  repositoryOf: () => "example/app",
  unusable: () => undefined,
};

export const [writer, reader, judge] = [1, 2, 3].map(id);

// My team with three bots, a project with its own ones, and an empty one.
export function first(): Places {
  const team: Workflow = {
    ...{ sourceId: teamId, on: true, openPR: true, review: [reader] },
    ...{ fix: author, final: judge, ci: writer, conflicts: writer },
  };
  return withWork(
    {
      bots: [
        bot(1, teamId, "Writer", "implementer"),
        bot(2, teamId, "Reader", "reviewer", { comments: true }),
        bot(3, teamId, "Judge", "chief"),
        bot(11, app, "Old writer", "implementer"),
        bot(12, app, "Cat", "reviewer", { instructions: "Look twice." }),
        bot(13, app, "Dog", "reviewer"),
        bot(14, app, "Rat", "tester"),
      ],
    },
    {
      workflow: team,
      reviewers: 4,
      rules: [],
      place: { sourceId: teamId, in: "ducky", summary: false },
    },
  );
}

export function done(
  request: TeamRequest,
  places: Places,
  more: Partial<Facts> = {},
): Outcome {
  const outcome = outcomeOf(request, places, { ...facts, ...more });
  assert.ok(!("problem" in outcome), JSON.stringify(outcome));
  return outcome;
}

export const refused = (
  request: TeamRequest,
  places: Places,
  problem: RegExp,
  more: Partial<Facts> = {},
) => {
  const outcome = outcomeOf(request, places, { ...facts, ...more });
  assert.ok("problem" in outcome, "It was accepted.");
  assert.match(outcome.problem, problem);
  return outcome.status;
};

// Both projects follow.
export const followed = (places = first()) =>
  done(
    {
      type: "follow",
      team: teamId,
      projects: [app, site].map((sourceId) =>
        firstStart(sourceId, teamId, places),
      ),
    },
    places,
  ).after;

export const names = (places: Places, sourceId: string) =>
  botsOf(places.bots, sourceId).map((b) => b.name);

export const named = (places: Places, sourceId: string, name: string) =>
  botsOf(places.bots, sourceId).find((b) => b.name === name)!;

// The names of the bots at each step.
export function steps(places: Places, sourceId: string) {
  const { bots, workflow, ...rest } = teamAt(sourceId, places);
  const nameOf = (worker?: string) =>
    bots.find((b) => b.id === worker)?.name ?? worker;
  const { ci, conflicts, final, fix, on, openPR, review } = workflow;
  return {
    ...{ on, openPR, review: review?.map(nameOf), reviewers: rest.reviewers },
    ...{ fix: nameOf(fix), final: nameOf(final), ci: nameOf(ci) },
    ...{ conflicts: nameOf(conflicts), in: rest.place.in },
    rules: rest.rules.map((r) => [nameOf(r.botId), r.lines]),
  };
}

export const save = (...bots: Bot[]): TeamEdit => ({
  on: "bots",
  request: { type: "save", bots },
});

export const remove = (id: string): TeamEdit => ({
  on: "bots",
  request: { type: "delete", id },
});

export const all = (edit: TeamEdit, more?: string): TeamRequest => ({
  ...{ type: "all", edit },
  ...(more !== undefined && { more }),
});

export const theirs = (places: Places, id: string) =>
  places.bots!.find((b) => b.id === id)!;

export const work = "team-00000000-0000-4000-8000-000000000001";

// Also another team, whose bots of the same kinds have another account. It has no final
// check, and its own project follows it.
export const [invoices, other] = ["/ducky-test/invoices", "/ducky-test/other"];

export function two(): Places {
  const settings = {
    ...{ orchestrator: "paseo", provider: "codex", account: "second" },
  } as const;
  const places = withWork(
    {
      ...first(),
      teams: [
        { id: teamId, name: "My team" },
        { id: work, name: "Client work" },
      ],
    },
    {
      workflow: {
        ...{ sourceId: work, on: true, openPR: false },
        ...{ review: [id(22)], fix: author },
      },
      ...{ reviewers: 2, rules: [] },
      place: { sourceId: work, in: "ducky", summary: false },
    },
  );
  places.bots!.push(
    bot(21, work, "Mason", "implementer", { settings }),
    bot(22, work, "Lens", "reviewer", { settings }),
    bot(23, work, "Scribe", "assistant", { settings }),
  );
  return starting(work, [invoices], followed(places));
}

// These projects start with a team, or go to it.
export const starting = (
  team: TeamRef,
  sourceIds: string[],
  places: Places,
  keep = false,
) =>
  done(
    {
      ...{ type: "follow", team },
      projects: sourceIds.map((id) => firstStart(id, team, places, keep)),
    },
    places,
  ).after;
