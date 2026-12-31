import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { botsOf } from "./bots.ts";
import { mergingOf } from "./final.ts";
import { firstStart } from "./follow-start.ts";
import { linkOf } from "./follow-sync.ts";
import { type Merging } from "./schema/checks.ts";
import {
  type FollowStart,
  type TeamRef,
  type TeamRequest,
  teamId,
} from "./schema/team.ts";
import { stable, teamAt, type Places } from "./team.ts";
import {
  all,
  app,
  bot,
  done,
  id,
  invoices,
  named,
  names,
  refused,
  save,
  site,
  starting,
  steps,
  two,
  work,
} from "./follow.fixture.ts";

const go = (
  team: TeamRef,
  start: FollowStart,
  places: Places,
  more?: Parameters<typeof done>[2],
) => done({ type: "follow", team, projects: [start] }, places, more);

const merges = (places: Places, by: "lead" | "you", ...ids: string[]) => {
  places.workflows!.merging = ids.map((sourceId): Merging => ({
    ...{ sourceId, by, guarded: ["deploy/"] },
    ...(by === "lead" && { since: "2026-01-01T00:00:00.000Z" }),
  }));
  return places;
};

// Site has its own Reader, no Judge, and one more line for Writer.
function changed() {
  const places = two();
  const link = linkOf(places, site)!;
  const from = (name: string) => named(places, teamId, name).id;
  let next = done(
    { type: "set", sourceId: site, bot: from("Reader"), as: "own" },
    places,
  ).after;
  next = done(
    { type: "set", sourceId: site, bot: from("Judge"), as: "left" },
    next,
  ).after;
  next = done(
    { type: "more", sourceId: site, bot: from("Writer"), more: "Use tabs." },
    next,
  ).after;
  const own = { ...named(next, site, "Reader"), instructions: "Look twice." };
  next = done({ type: "here", edit: save(own) }, next).after;
  return { places: next, link };
}

test("A project goes to another team, and its bots of the same kind keep their IDs", () => {
  const places = two();
  const before = ["Writer", "Reader", "Judge"].map(
    (name) => named(places, site, name).id,
  );
  const { after, projects } = go(work, firstStart(site, work, places), places);
  assert.deepEqual(names(after, site).toSorted(), ["Lens", "Mason", "Scribe"]);
  assert.equal(named(after, site, "Mason").id, before[0]);
  assert.equal(named(after, site, "Lens").id, before[1]);
  // The final check of the old team goes, and its row stays for the names of its agents.
  assert.equal(after.bots!.find((b) => b.id === before[2])!.deleted, true);
  assert.deepEqual(projects[0].bots.map((b) => [b.name, b.how]).toSorted(), [
    ["Judge", "removed"],
    ["Lens", "changed"],
    ["Mason", "changed"],
    ["Scribe", "added"],
  ]);
  assert.ok(
    projects[0].bots
      .find((b) => b.name === "Mason")!
      .what.some((d) => d.what === "Account"),
  );
  assert.deepEqual(steps(after, site), steps(after, work));
  assert.equal(linkOf(after, site)!.team, work);
  for (const place of [app, invoices, teamId, work])
    assert.equal(stable(teamAt(place, after)), stable(teamAt(place, places)));
  // The same request again changes nothing, also when its answer was lost.
  const again = go(work, firstStart(site, work, places), after);
  assert.equal(again.asks, false);
  assert.equal(stable(teamAt(site, again.after)), stable(teamAt(site, after)));
});

test("With Keep, what the project has of its own goes with it to the other team", () => {
  const { places } = changed();
  const reader = named(places, site, "Reader");
  const writer = named(places, site, "Writer").id;
  const start = firstStart(site, work, places, true);
  const { after } = go(work, start, places);
  assert.deepEqual(named(after, site, "Reader"), reader);
  const links = linkOf(after, site)!.bots;
  assert.equal(links.find((l) => l.id === reader.id)!.as, "own");
  assert.equal(links.find((l) => l.id === writer)!.more, "Use tabs.");
  assert.match(named(after, site, "Mason").instructions, /Use tabs\.$/);
  // No bot of the new team takes the place of the Judge that the project goes without.
  assert.ok(!botsOf(after.bots, site).some((b) => b.kind === "chief"));
});

test("Without Keep, the project gets the other team as it is, and what it adds stays", () => {
  const { places } = changed();
  const { after } = go(work, firstStart(site, work, places), places);
  assert.deepEqual(names(after, site).toSorted(), ["Lens", "Mason", "Scribe"]);
  assert.equal(named(after, site, "Lens").instructions, "Be brief.");
  assert.match(named(after, site, "Mason").instructions, /Use tabs\.$/);
  const { bots, ownWorkflow } = linkOf(after, site)!;
  assert.ok(bots.every((b) => !b.as));
  assert.equal(ownWorkflow, undefined);
});

test("A bot that goes without in the old team stays out of the new one only with Keep", () => {
  // Client work now also has a Chief of Staff.
  const { places } = changed();
  const chief = bot(24, work, "Arbiter", "chief");
  const both = done(all(save(chief)), places).after;
  const has = (keep: boolean) =>
    names(starting(work, [site], both, keep), site).includes("Arbiter");
  assert.deepEqual([has(true), has(false)], [false, true]);
});

test("The workflow of the project stays only with Keep", () => {
  let places = two();
  places = done({ type: "set", sourceId: site, as: "own" }, places).after;
  const kept = starting(work, [site], places, true);
  assert.equal(linkOf(kept, site)!.ownWorkflow, true);
  assert.equal(teamAt(site, kept).workflow.openPR, true);
  const same = starting(work, [site], places);
  assert.equal(teamAt(site, same).workflow.openPR, false);
});

test("A bot that only the project has stays, whatever the owner chooses", () => {
  const places = two();
  const rat = named(places, app, "Rat");
  for (const keep of [true, false])
    assert.deepEqual(
      named(starting(work, [app], places, keep), app, "Rat"),
      rat,
    );
});

test("A version of the project without a new bot stays only with Keep, and is then its own", () => {
  // Invoices has its own Scribe, and My team has no bot of that kind.
  const places = done(
    { type: "set", sourceId: invoices, bot: id(23), as: "own" },
    two(),
  ).after;
  const scribe = named(places, invoices, "Scribe");
  const keep = firstStart(invoices, teamId, places, true);
  assert.deepEqual(keep.stay, [scribe.id]);
  const { after } = go(teamId, keep, places);
  assert.deepEqual(named(after, invoices, "Scribe"), scribe);
  assert.ok(!linkOf(after, invoices)!.bots.some((l) => l.id === scribe.id));
  const without = starting(teamId, [invoices], places);
  assert.ok(!names(without, invoices).includes("Scribe"));
  // Only such a version can stay.
  const other = named(places, invoices, "Lens").id;
  refused(
    { type: "follow", team: teamId, projects: [{ ...keep, stay: [other] }] },
    places,
    /changed since/,
  );
});

test("A bot that the project kept when it left a team can be chosen when it comes back", () => {
  const own = done(
    { type: "set", sourceId: invoices, bot: id(23), as: "own" },
    two(),
  ).after;
  const scribe = named(own, invoices, "Scribe");
  const left = starting(teamId, [invoices], own, true);
  const first = firstStart(invoices, work, left, true);
  const request = (start: FollowStart): TeamRequest => ({
    ...{ type: "follow", team: work, projects: [start] },
  });
  // The names are the same, so the owner has to say which bot it is.
  refused(request(first), left, /two bots with the name Scribe/);
  const bots = first.bots.map((line) =>
    line.from === id(23)
      ? { ...line, id: scribe.id, keep: true as const }
      : line,
  );
  const { after } = go(work, { ...first, bots }, left);
  assert.deepEqual(named(after, invoices, "Scribe"), scribe);
  assert.equal(
    linkOf(after, invoices)!.bots.find((l) => l.id === scribe.id)!.as,
    "own",
  );
});

test("An account that cannot be used refuses the change of team, and not a first start", () => {
  const places = two();
  const unusable = (_: string, { name }: { name: string }) => ({
    why: `The account of ${name} is signed out.`,
  });
  const request = (sourceId: string): TeamRequest => ({
    ...{ type: "follow", team: work },
    projects: [firstStart(sourceId, work, places)],
  });
  refused(
    request(site),
    places,
    /^The account of Mason is signed out\. Nothing was changed\.$/,
    { unusable },
  );
  const { projects } = done(request("/ducky-test/new"), places, { unusable });
  assert.equal(projects[0].held.length, 3);
});

test("Who merges goes back to the owner without a final check, and the effect says so", () => {
  const places = merges(two(), "lead", app, site);
  const { after, projects } = go(work, firstStart(site, work, places), places);
  assert.equal(projects[0].mergesYou, true);
  assert.equal(projects[0].resets, undefined);
  assert.deepEqual(after.workflows!.merging, [
    places.workflows!.merging![0],
    { sourceId: site, by: "you", guarded: ["deploy/"] },
  ]);
});

test("The effect says when Ducky starts to merge or to answer in a project of another team", () => {
  // The owner let Ducky merge in Invoices, which has no final check yet.
  const places = merges(two(), "lead", invoices);
  places.workflows!.answering!.push({ sourceId: teamId, by: "lead" });
  const start = firstStart(invoices, teamId, places);
  const { after, projects } = go(teamId, start, places);
  assert.equal(projects[0].merges, true);
  assert.equal(projects[0].answers, true);
  assert.equal(projects[0].mergesYou, undefined);
  assert.equal(mergingOf(after.workflows!.merging, invoices).by, "lead");
});

test("A project that leaves the answers of its team for those of the owner says so", () => {
  const places = two();
  places.workflows!.answering!.push({ sourceId: teamId, by: "lead" });
  const start = firstStart(site, work, places);
  const { projects } = go(work, start, places);
  assert.equal(projects[0].answersYou, true);
  assert.equal(projects[0].resets, undefined);
  // A choice of the project itself stays.
  places.workflows!.answering!.push({ sourceId: site, by: "lead" });
  assert.equal(go(work, start, places).projects[0].answersYou, undefined);
});

test("The next project of the same owner starts with the team that was chosen last", () => {
  const owners = (places: Places) =>
    places.teams!.map(({ name, owners }) => [name, owners]);
  const places = two();
  assert.deepEqual(owners(places), [
    ["My team", undefined],
    ["Client work", ["example"]],
  ]);
  const { after } = go(teamId, firstStart(invoices, teamId, places), places);
  assert.deepEqual(owners(after), [
    ["My team", ["example"]],
    ["Client work", undefined],
  ]);
});
