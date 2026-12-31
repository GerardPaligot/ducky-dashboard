import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeOf } from "./follow.ts";
import { firstStart } from "./follow-start.ts";
import { type Facts } from "./follow-sync.ts";
import { placeDifferences } from "./local.ts";
import { type ReviewPlace } from "./schema/local.ts";
import { teamId, type TeamRequest } from "./schema/team.ts";
import { firstWorkflow } from "./workflows-bots.ts";
import { teamAt, withWork, type Places } from "./team.ts";

const [app, site] = ["/ducky-test/app", "/ducky-test/site"];
const place = (more: Partial<ReviewPlace> = {}): ReviewPlace => ({
  ...{ sourceId: teamId, in: "ducky", summary: false, ...more },
});

test("A project that copies a team gets what it corrects", () => {
  const team = withWork(
    { bots: [] },
    {
      ...{ workflow: firstWorkflow(teamId), reviewers: 4, rules: [] },
      place: place({ corrects: "bugs" }),
    },
  );
  assert.equal(teamAt(teamId, team).place.corrects, "bugs");
  const { workflow, ...rest } = teamAt(teamId, team);
  const copied = withWork(team, {
    ...{ ...rest, workflow: { ...workflow, sourceId: app } },
    place: { ...rest.place, sourceId: app },
  });
  assert.equal(teamAt(app, copied).place.corrects, "bugs");
  assert.equal(teamAt(site, copied).place.corrects, undefined);
});

test("The choice is a difference only when it differs", () => {
  const [all, bugs] = [place(), place({ corrects: "bugs" })];
  assert.deepEqual(placeDifferences(all, all, false), []);
  const row = {
    what: "What does it correct?",
    before: "Correct everything",
    after: "Correct bugs and missing tests",
  };
  assert.deepEqual(placeDifferences(all, bugs, false), [row]);
  // Work that stays on this Mac has the choice too, and no other place.
  const github = place({ in: "github", corrects: "bugs" });
  assert.deepEqual(placeDifferences(all, github, true), [row]);
});

test("The choice of My team goes to a project that follows it", () => {
  const facts: Facts = {
    ...{ isHere: () => true, nameOf: (id) => id, unusable: () => undefined },
    repositoryOf: () => "example/app",
  };
  const done = (request: TeamRequest, places: Places) => {
    const outcome = outcomeOf(request, places, facts);
    assert.ok(!("problem" in outcome), JSON.stringify(outcome));
    return outcome.after;
  };
  const team = withWork(
    {
      bots: [
        {
          ...{ id: "00000000-0000-4000-8000-000000000001", name: "Reader" },
          ...{ kind: "reviewer", sourceId: teamId, picture: "cat" },
          ...{ comments: false, instructions: "Be brief." },
          settings: {
            ...{ orchestrator: "paseo", account: "codex", provider: "codex" },
          },
        },
      ],
    },
    {
      ...{ workflow: firstWorkflow(teamId), reviewers: 4, rules: [] },
      place: place(),
    },
  );
  const followed = done(
    { type: "follow", team: teamId, projects: [firstStart(app, teamId, team)] },
    team,
  );
  assert.equal(teamAt(app, followed).place.corrects, undefined);
  const after = done(
    {
      type: "all",
      edit: {
        on: "workflow",
        request: { type: "place", ...place({ corrects: "bugs" }) },
      },
    },
    followed,
  );
  assert.equal(teamAt(app, after).place.corrects, "bugs");
});
