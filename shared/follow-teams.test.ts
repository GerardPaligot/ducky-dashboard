import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answererOf } from "./blocked.ts";
import { botsOf } from "./bots.ts";
import { linkOf } from "./follow-sync.ts";
import { teamId, type CopyRequest, type TeamRequest } from "./schema/team.ts";
import { stable, teamAt, type Places } from "./team.ts";
import {
  all,
  app,
  done,
  far,
  id,
  invoices,
  named,
  names,
  refused,
  remove,
  save,
  site,
  steps,
  two,
  work,
} from "./follow.fixture.ts";

const third = "team-00000000-0000-4000-8000-000000000002";

const inPlace = (places: Places, sourceId: string) =>
  stable([teamAt(sourceId, places), linkOf(places, sourceId)]);

// The bots of a place, as the form sends them for a new team.
const copyTo = (
  to: CopyRequest["to"],
  from: string,
  places: Places,
): CopyRequest => ({
  ...{ from, to },
  bots: botsOf(places.bots, from).map((b, i) => ({
    ...{ from: b.id, id: id(40 + i), name: b.name },
    ...{ instructions: b.instructions, settings: b.settings },
  })),
});

const creates = (name: string, copy?: CopyRequest): TeamRequest => ({
  ...{ type: "create", team: { id: third, name } },
  ...(copy && { copy }),
});

test("A change of one team leaves the other team and its projects as they were", () => {
  const places = two();
  for (const [team, changed, same] of [
    [teamId, [teamId, app, site], [work, invoices]],
    [work, [work, invoices], [teamId, app, site]],
  ] as const) {
    const [implementer, reviewer] = botsOf(places.bots, team);
    for (const edit of [
      save({ ...implementer, instructions: "New." }),
      remove(reviewer.id),
    ]) {
      const { after, projects } = done(all(edit), places);
      assert.deepEqual(
        projects.map((p) => p.sourceId),
        changed.slice(1),
      );
      for (const place of changed)
        assert.notEqual(inPlace(after, place), inPlace(places, place));
      for (const place of same)
        assert.equal(inPlace(after, place), inPlace(places, place));
    }
  }
});

test("A new team starts empty, or with the bots of a project or of another team", () => {
  const places = two();
  const empty = done(creates("Tools"), places);
  assert.equal(empty.asks, false);
  assert.deepEqual(empty.after.teams!.at(-1), { id: third, name: "Tools" });
  assert.deepEqual(names(empty.after, third), []);
  for (const from of [app, work, teamId]) {
    const { after } = done(
      creates("Tools", copyTo(third, from, places)),
      places,
    );
    assert.deepEqual(names(after, third), names(places, from));
    const at = steps(after, third);
    assert.deepEqual(at, steps(places, from));
    // Neither the team that gives them nor any project changes.
    for (const place of [app, site, invoices, teamId, work])
      assert.equal(inPlace(after, place), inPlace(places, place));
  }
});

test("A copy of a team also takes who answers its blocked agents", () => {
  const places = two();
  places.workflows!.answering!.push({ sourceId: work, by: "lead" });
  const answers = (from: string) => {
    const { after } = done(
      creates("Tools", copyTo(third, from, places)),
      places,
    );
    return after.workflows!.answering!.find((a) => a.sourceId === third)?.by;
  };
  assert.equal(answers(work), "lead");
  assert.equal(answers(invoices), undefined);
});

test("Two teams never have the same name", () => {
  const places = two();
  const taken = /^Another team is called Client work\. Choose another name\.$/;
  assert.equal(refused(creates("client WORK"), places, taken), 409);
  const rename = (team: typeof teamId | typeof work, name: string) =>
    ({ type: "rename", team, name }) as const;
  refused(rename(teamId, "CLIENT WORK"), places, taken);
  // The same team can write its own name in another way.
  const { after } = done(rename(work, "client work"), places);
  assert.equal(after.teams![1].name, "client work");
  assert.equal(after.teams![0], places.teams![0]);
});

test("The same request to create a team again changes nothing", () => {
  const places = two();
  const request = creates("Tools", copyTo(third, app, places));
  const { after } = done(request, places);
  assert.equal(stable(done(request, after).after), stable(after));
  // Its name went to another request meanwhile.
  refused(creates("Others"), after, /changed since you opened this/);
});

test("A team with projects cannot be deleted, and the answer names them", () => {
  const places = two();
  const gone = (team: typeof teamId | typeof work): TeamRequest => ({
    ...{ type: "remove", team },
  });
  assert.equal(
    refused(gone(teamId), places, /^app and site follow My team\. /),
    409,
  );
  refused(gone(work), places, /^invoices follows Client work\. /);
  const free = done({ type: "stop", sourceId: invoices }, places).after;
  // A project that is not in Ducky any more does not count.
  free.follows!.push({ sourceId: far, team: work, bots: [] });
  free.workflows!.answering!.push({ sourceId: work, by: "lead" });
  const { after } = done(gone(work), free);
  assert.ok(!stable(after).includes(work), "Something of the team is left.");
  for (const place of [app, site, teamId, invoices])
    assert.equal(inPlace(after, place), inPlace(free, place));
  assert.equal(stable(done(gone(work), after).after), stable(after));
  // A project keeps its bots, and what another device sends to the team is refused.
  assert.ok(named(after, invoices, "Mason"));
  refused(all(save(named(free, work, "Mason"))), after, /changed since/);
});

test("Only the first team speaks for the projects without a row of their own", () => {
  const places = two();
  places.workflows!.answering!.push(
    { sourceId: teamId, by: "lead" },
    { sourceId: work, by: "lead" },
  );
  const by = (sourceId: string) =>
    answererOf(
      { answering: places.workflows!.answering, follows: places.follows },
      sourceId,
    );
  assert.deepEqual([app, invoices].map(by), ["lead", "lead"]);
  const stopped = done({ type: "stop", sourceId: invoices }, places).after;
  assert.deepEqual(
    stopped.workflows!.answering!.find((a) => a.sourceId === invoices),
    { sourceId: invoices, by: "you", first: true },
  );
});
