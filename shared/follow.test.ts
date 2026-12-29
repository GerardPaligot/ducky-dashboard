import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { botsOf } from "./bots.ts";
import {
  firstStart,
  joined,
  linkOf,
  outcomeOf,
  relinked,
  standing,
  wayOf,
  type Facts,
  type Outcome,
} from "./follow.ts";
import { type Bot } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";
import {
  teamId,
  type Following,
  type TeamEdit,
  type TeamRequest,
} from "./schema/team.ts";
import { author, type Workflow } from "./schema/workflows.ts";
import { folderRepository } from "../services/none/index.ts";
import { teamAt, withWork, type Places } from "./team.ts";

const [app, site, far] = ["/ducky-test/app", "/ducky-test/site", "/far"];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const bot = (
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

const facts: Facts = {
  isHere: (sourceId) => sourceId !== far,
  nameOf: (sourceId) => sourceId.split("/").at(-1)!,
  repositoryOf: () => "example/app",
  unusable: () => undefined,
};

const [writer, reader, judge] = [1, 2, 3].map(id);

// My team with three bots, a project with its own ones, and an empty one.
function first(): Places {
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

function done(
  request: TeamRequest,
  places: Places,
  more: Partial<Facts> = {},
): Outcome {
  const outcome = outcomeOf(request, places, { ...facts, ...more });
  assert.ok(!("problem" in outcome), JSON.stringify(outcome));
  return outcome;
}

const refused = (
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
const followed = (places = first()) =>
  done(
    {
      type: "follow",
      projects: [app, site].map((sourceId) => firstStart(sourceId, places)),
    },
    places,
  ).after;

const names = (places: Places, sourceId: string) =>
  botsOf(places.bots, sourceId).map((b) => b.name);

const named = (places: Places, sourceId: string, name: string) =>
  botsOf(places.bots, sourceId).find((b) => b.name === name)!;

// The names of the bots at each step.
function steps(places: Places, sourceId: string) {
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

const save = (...bots: Bot[]): TeamEdit => ({
  on: "bots",
  request: { type: "save", bots },
});

const remove = (id: string): TeamEdit => ({
  on: "bots",
  request: { type: "delete", id },
});

const all = (edit: TeamEdit, more?: string): TeamRequest => ({
  ...{ type: "all", edit },
  ...(more !== undefined && { more }),
});

const theirs = (places: Places, id: string) =>
  places.bots!.find((b) => b.id === id)!;

test("A project starts with the bots and the workflow of My team, and its bots keep their IDs", () => {
  const places = first();
  assert.deepEqual(
    firstStart(app, places).bots.map((b) => b.id),
    [id(11), id(12), undefined],
  );
  const after = followed(places);
  assert.deepEqual(names(after, app), [
    ...["Writer", "Reader", "Dog", "Rat", "Judge"],
  ]);
  assert.equal(named(after, app, "Writer").id, id(11));
  assert.equal(named(after, app, "Reader").instructions, "Be brief.");
  const expected = {
    ...{ on: true, openPR: true, review: ["Reader"], reviewers: 4 },
    ...{ fix: author, final: "Judge", ci: "Writer", conflicts: "Writer" },
    ...{ in: "ducky", rules: [] },
  };
  for (const sourceId of [app, site, teamId])
    assert.deepEqual(steps(after, sourceId), expected);
  // The same request again changes nothing, also when its answer was lost.
  const again = done(
    { type: "follow", projects: [firstStart(site, first())] },
    after,
  );
  assert.equal(again.asks, false);
});

test("Each kind of change of My team reaches the projects, and the preview names it", () => {
  const places = followed();
  const model = { ...theirs(places, reader).settings, model: "small" };
  const changed = done(
    all(save({ ...theirs(places, reader), settings: model })),
    places,
  );
  assert.equal(changed.asks, true);
  assert.deepEqual(
    changed.projects.map((p) => [p.sourceId, p.bots[0].what]),
    [app, site].map((sourceId) => [
      sourceId,
      [{ what: "Model", before: "Default", after: "small" }],
    ]),
  );
  // A new one comes, then gets a step with a rule, and then goes.
  const rat = bot(4, teamId, "Mouse", "tester");
  let next = done(all(save(rat)), changed.after).after;
  const { workflow } = teamAt(teamId, next);
  const review = [reader, rat.id];
  const request = { type: "save", workflow: { ...workflow, review } } as const;
  next = done(all({ on: "workflow", request }), next).after;
  const rule = { lines: 9 };
  next = done(
    all({
      on: "workflow",
      request: { type: "rule", sourceId: teamId, botId: rat.id, rule },
    }),
    next,
  ).after;
  for (const sourceId of [app, site]) {
    assert.deepEqual(steps(next, sourceId).review, ["Reader", "Mouse"]);
    assert.deepEqual(steps(next, sourceId).rules, [["Mouse", 9]]);
  }
  const gone = done(all(remove(rat.id)), next);
  assert.deepEqual(
    gone.projects.map((p) => p.bots.map((b) => [b.name, b.how])),
    [[["Mouse", "removed"]], [["Mouse", "removed"]]],
  );
  assert.deepEqual(steps(gone.after, site).review, ["Reader"]);
  // Its older agents still have its name.
  assert.equal(
    gone.after.bots!.filter((b) => b.name === "Mouse" && b.deleted).length,
    3,
  );
  // Who reviews where, and how many.
  const place = { sourceId: teamId, in: "github", summary: true } as const;
  next = done(
    all({ on: "workflow", request: { type: "place", ...place } }),
    gone.after,
  ).after;
  next = done(
    all({
      on: "reviewers",
      request: { type: "reviewers", sourceId: teamId, reviewers: 2 },
    }),
    next,
  ).after;
  assert.equal(steps(next, app).in, "github");
  assert.equal(steps(next, app).reviewers, 2);
});

test("What a project has of its own stays, and the preview says so", () => {
  let places = followed();
  const own = { ...named(places, app, "Reader"), name: "Our reader" };
  assert.equal(wayOf(save(own), places, facts), "ask");
  places = done({ type: "here", edit: save(own) }, places).after;
  // It is at the same step, and another change of it asks nothing.
  assert.deepEqual(steps(places, app).review, ["Our reader"]);
  assert.equal(wayOf(save(own), places, facts), "plain");
  const edit = save({ ...theirs(places, reader), instructions: "New." });
  const { after, projects } = done(all(edit), places);
  assert.equal(named(after, app, "Our reader").instructions, "Be brief.");
  assert.equal(named(after, site, "Reader").instructions, "New.");
  const [here] = projects.filter((p) => p.sourceId === app);
  assert.deepEqual(here.keeps, [{ name: "Reader", as: "own" }]);
  assert.deepEqual(here.bots, []);
  // It stays, also when My team deletes the original.
  const later = done(all(remove(reader)), after).after;
  assert.ok(names(later, app).includes("Our reader"));
  assert.ok(!names(later, site).includes("Reader"));
  // It follows again.
  const back = done(
    { type: "set", sourceId: app, bot: reader, as: "team" },
    after,
  );
  assert.equal(back.asks, true);
  assert.equal(named(back.after, app, "Reader").instructions, "New.");
  assert.equal(named(back.after, app, "Reader").id, own.id);
});

test("A workflow of its own stays, and the bots still follow", () => {
  let places = followed();
  const { workflow } = teamAt(app, places);
  const edit: TeamEdit = {
    on: "workflow",
    request: { type: "save", workflow: { ...workflow, openPR: false } },
  };
  assert.equal(wayOf(edit, places, facts), "ask");
  places = done({ type: "here", edit }, places).after;
  const off = { ...teamAt(teamId, places).workflow, on: false };
  const { after, projects } = done(
    all({ on: "workflow", request: { type: "save", workflow: off } }),
    places,
  );
  assert.equal(steps(after, app).on, true);
  assert.equal(steps(after, site).on, false);
  assert.deepEqual(projects.find((p) => p.sourceId === app)!.keeps, [
    { name: "Workflow", as: "own" },
  ]);
  assert.deepEqual(standing(app, after, facts)!.workflow, [
    { what: "Workflow", before: "Off", after: "On" },
    {
      what: "Open the pull request without asking me",
      ...{ before: "Yes", after: "No" },
    },
  ]);
  const back = done({ type: "set", sourceId: app, as: "team" }, after).after;
  assert.deepEqual(steps(back, app), steps(back, teamId));
});

test("A new name alone does not change the workflow", () => {
  const places = followed();
  const edit = save({ ...theirs(places, reader), name: "Lens" });
  const { projects } = done(all(edit), places);
  for (const { bots, workflow } of projects) {
    assert.deepEqual(bots[0].what, [
      { what: "Name", before: "Reader", after: "Lens" },
    ]);
    assert.deepEqual(workflow, []);
  }
});

test("A workflow of its own compares the same bots, also with other names", () => {
  let places = followed();
  const own = { ...named(places, app, "Reader"), name: "Our reader" };
  places = done({ type: "here", edit: save(own) }, places).after;
  const edit: TeamEdit = {
    on: "reviewers",
    request: { type: "reviewers", sourceId: app, reviewers: 5 },
  };
  places = done({ type: "here", edit }, places).after;
  assert.deepEqual(standing(app, places, facts)!.workflow, [
    { what: "Reviewers for one task", before: "4", after: "5" },
  ]);
});

test("A bot that is left out leaves the steps, and comes back with its ID", () => {
  let places = followed();
  const { id: own } = named(places, app, "Judge");
  places = done({ type: "here", edit: remove(own) }, places).after;
  assert.ok(!names(places, app).includes("Judge"));
  assert.equal(steps(places, app).final, undefined);
  // Another change of the workflow does not bring it back.
  const { workflow } = teamAt(teamId, places);
  const openPR = false;
  const edit: TeamEdit = {
    on: "workflow",
    request: { type: "save", workflow: { ...workflow, openPR } },
  };
  places = done(all(edit), places).after;
  assert.equal(steps(places, app).openPR, false);
  assert.equal(steps(places, app).final, undefined);
  assert.equal(steps(places, site).final, "Judge");
  // Also in a workflow of its own, nothing is left of it.
  const mine = review(places, app, "Reader");
  const kept = done({ type: "here", edit: mine }, places).after;
  const gone = named(kept, app, "Reader").id;
  const { workflows } = done({ type: "here", edit: remove(gone) }, kept).after;
  assert.ok(!JSON.stringify(workflows).includes(gone));
  const { after } = done(
    { type: "set", sourceId: app, bot: judge, as: "team" },
    places,
  );
  assert.equal(named(after, app, "Judge").id, own);
  assert.equal(steps(after, app).final, "Judge");
});

test("A change of a project goes to all of them without what only this project misses", () => {
  let places = followed();
  const own = named(places, app, "Judge");
  places = done({ type: "here", edit: remove(own.id) }, places).after;
  const { workflow } = teamAt(app, places);
  const fixer = named(places, app, "Writer");
  const edit = {
    on: "workflow",
    request: { type: "save", workflow: { ...workflow, fix: fixer.id } },
  } as const;
  places = done(all(edit), places).after;
  for (const sourceId of [app, site, teamId])
    assert.equal(steps(places, sourceId).fix, "Writer");
  // The final check of the others stays.
  assert.equal(steps(places, teamId).final, "Judge");
  // A bot that only this project has cannot be in the workflow of the others.
  const review = [...workflow.review!, named(places, app, "Rat").id];
  const wrong = { type: "save", workflow: { ...workflow, review } } as const;
  refused(all({ on: "workflow", request: wrong }), places, /Only here/);
  // The bot too, with what this project adds.
  const { settings, ...rest } = fixer;
  const bigger = { ...rest, settings: { ...settings, model: "big" } };
  places = done(all(save(bigger), "Use the folder src."), places).after;
  assert.equal(theirs(places, writer).instructions, "Be brief.");
  for (const sourceId of [app, site])
    assert.equal(named(places, sourceId, "Writer").settings.model, "big");
  assert.equal(
    named(places, app, "Writer").instructions,
    "Be brief.\n\nUse the folder src.",
  );
  assert.equal(named(places, site, "Writer").instructions, "Be brief.");
});

test("What a project adds comes after the instructions of My team, and both have one limit", () => {
  let places = followed();
  const more = { type: "more", sourceId: app, bot: reader } as const;
  places = done({ ...more, more: "Read `docs`." }, places).after;
  const edit = save({ ...theirs(places, reader), instructions: "New." });
  places = done(all(edit), places).after;
  assert.equal(
    named(places, app, "Reader").instructions,
    joined("New.", "Read `docs`."),
  );
  refused({ ...more, more: "a".repeat(4095) }, places, /5 characters too long/);
  const long = save({
    ...theirs(places, reader),
    instructions: "a".repeat(4090),
  });
  refused(all(long), places, /Reader are 8 characters too long.* app adds/);
  places = done({ ...more, more: "" }, places).after;
  assert.equal(named(places, app, "Reader").instructions, "New.");
});

test("A setup that cannot be used stays as it was, and says why", () => {
  const places = followed();
  const why = "Reader uses Orca, which does not have this project.";
  const unusable: Facts["unusable"] = (sourceId, { settings }) =>
    sourceId === app && settings.orchestrator === "orca" ? { why } : undefined;
  const settings = {
    ...theirs(places, reader).settings,
    orchestrator: "orca",
  } as const;
  const edit = save({ ...theirs(places, reader), name: "Lens", settings });
  const { after, projects } = done(all(edit), places, { unusable });
  const kept = named(after, app, "Lens");
  assert.equal(kept.settings.orchestrator, "paseo");
  assert.equal(named(after, site, "Lens").settings.orchestrator, "orca");
  assert.deepEqual(projects[0].held, [{ id: kept.id, name: "Lens", why }]);
  // A new one has no last setup, so the workflow goes on without it.
  const mouse = bot(4, teamId, "Mouse", "tester", { settings });
  const added = done(all(save(mouse)), after, { unusable }).after;
  assert.ok(!names(added, app).includes("Mouse"));
  assert.ok(names(added, site).includes("Mouse"));
  // Both come once it works again.
  const update = done({ type: "update" }, added);
  assert.equal(update.asks, true);
  assert.ok(names(update.after, app).includes("Mouse"));
  assert.ok(linkOf(update.after, app)!.bots.every((l) => !l.held));
  // A tool that does not answer changes nothing.
  const status = refused(all(edit), places, /changed in any project/, {
    unusable: () => ({ why: "Paseo did not answer.", unsure: true }),
  });
  assert.equal(status, 502);
});

test("A name that a project already has is refused with the name of the project", () => {
  const places = followed();
  const edit = save({ ...theirs(places, judge), name: "rat" });
  refused(all(edit), places, /^app has two bots with the name rat\./);
  refused(
    all(save({ ...theirs(places, judge), name: "Reader" })),
    places,
    /^Another bot of My team is called Reader/,
  );
});

test("A project stops with what it has, and one that is not in Ducky never changes", () => {
  const places = followed();
  const stopped = done({ type: "stop", sourceId: app }, places).after;
  assert.deepEqual(stopped.bots, places.bots);
  const edit = save({ ...theirs(places, reader), instructions: "New." });
  const { after } = done(all(edit), stopped);
  assert.equal(named(after, app, "Reader").instructions, "Be brief.");
  assert.equal(
    refused({ type: "stop", sourceId: far }, places, /Add this project/),
    403,
  );
  const away = done(all(edit), places, { isHere: (id) => id === site });
  assert.equal(named(away.after, app, "Reader").instructions, "Be brief.");
});

test("The bots of a project become My team, and the others keep the IDs of theirs", () => {
  const places = followed();
  const before = named(places, site, "Reader").id;
  const edit: TeamEdit = {
    on: "copy",
    request: {
      from: app,
      bots: ["Writer", "Reader", "Rat"].map((name, i) => {
        const { id: from, ...own } = named(places, app, name);
        const { instructions, settings } = own;
        return {
          ...{ from, id: [writer, reader, id(9)][i], instructions, settings },
          name: name === "Reader" ? "Lens" : name,
        };
      }),
    },
  };
  const { after } = done(all(edit), places);
  assert.deepEqual(names(after, teamId), ["Writer", "Lens", "Rat"]);
  assert.equal(named(after, site, "Lens").id, before);
  assert.deepEqual(names(after, site), ["Writer", "Lens", "Rat"]);
  // It does not change: what is not the same any more is its own.
  assert.deepEqual(after.bots!.filter((b) => b.sourceId === app).toSorted(), [
    ...places.bots!.filter((b) => b.sourceId === app).toSorted(),
  ]);
  assert.deepEqual(steps(after, app), steps(places, app));
  const { bots, ownWorkflow } = linkOf(after, app)!;
  assert.deepEqual(
    bots.map((b) => b.as),
    [undefined, "own", undefined],
  );
  assert.equal(ownWorkflow, true);
});

test("The same request to delete a bot again changes nothing", () => {
  const places = followed();
  const own = remove(named(places, app, "Judge").id);
  for (const request of [
    all(remove(judge)),
    { type: "here", edit: own } as const,
  ]) {
    const { after } = done(request, places);
    const again = done(request, after);
    assert.equal(again.asks, false);
    assert.deepEqual(again.after, after);
  }
});

test("A format that is too long for the prompt is refused, also in one project only", () => {
  const places = first();
  places.bots!.push(
    ...[bot(5, teamId, "Planner", "architect"), bot(15, app, "P", "architect")],
  );
  const start = followed(places);
  const own = { ...named(start, app, "Planner"), format: "a".repeat(8000) };
  refused({ type: "here", edit: save(own) }, start, /too long for app/);
  const { id: from } = theirs(start, id(5));
  refused(all(save({ ...own, id: from, sourceId: teamId })), start, /too long/);
});

test("What an older release changed waits for the owner, and nothing is lost", () => {
  const places = followed();
  const old: Places = {
    ...places,
    bots: places.bots!.map((b) =>
      b.id === reader ? { ...b, instructions: "Older." } : b,
    ),
  };
  const { behind } = standing(app, old, facts)!;
  assert.deepEqual(behind!.bots[0].what, [{ what: "Instructions" }]);
  assert.equal(standing(app, places, facts)!.behind, undefined);
  const { after } = done({ type: "update" }, old);
  assert.equal(named(after, app, "Reader").instructions, "Older.");
  // It replaced all of My team, so no bot is the one that the project followed.
  const replaced: Places = {
    ...places,
    bots: [
      ...places.bots!.filter((b) => b.sourceId !== teamId),
      bot(21, teamId, "Fresh", "optimizer"),
    ],
  };
  const kept = done({ type: "update" }, replaced).after;
  assert.ok(names(kept, app).includes("Reader"));
  assert.ok(names(kept, app).includes("Fresh"));
});

test("The value of what the owner saw changes with each place that counts", () => {
  const places = followed();
  const request = all(remove(judge));
  const { seen } = done(request, places);
  assert.equal(done(request, structuredClone(places)).seen, seen);
  const other = bot(30, far, "Else", "reviewer");
  const more = { ...places, bots: [...places.bots!, other] };
  assert.equal(done(request, more).seen, seen);
  const changed = done({ type: "stop", sourceId: site }, places).after;
  assert.notEqual(done(request, changed).seen, seen);
  const link: Following = { ...linkOf(places, app)!, ownWorkflow: true };
  const own = { ...places, follows: [link, linkOf(places, site)!] };
  assert.notEqual(done(request, own).seen, seen);
});

test("Ducky never merges in an empty project because it starts to follow", () => {
  const places = first();
  places.workflows!.merging = [app, site].map((sourceId) => ({
    ...{ sourceId, by: "lead", guarded: ["deploy/"] },
    since: "2026-01-01T00:00:00.000Z",
  }));
  const start = (sourceId: string) =>
    done({ type: "follow", projects: [firstStart(sourceId, places)] }, places);
  const empty = start(site);
  assert.deepEqual(empty.after.workflows!.merging![1], {
    ...{ sourceId: site, by: "you", guarded: ["deploy/"] },
  });
  assert.equal(empty.projects[0].merges, undefined);
  // The owner chose it in the other one, so the preview says what comes with it.
  const full = start(app);
  assert.equal(full.after.workflows!.merging![0].by, "lead");
  assert.equal(full.projects[0].merges, true);
});

const rule = (sourceId: string, botId: string, lines: number): TeamEdit => ({
  on: "workflow",
  request: { type: "rule", sourceId, botId, rule: { lines } },
});

const review = (places: Places, sourceId: string, ...bots: string[]) => {
  const { workflow } = teamAt(sourceId, places);
  const review = bots.map((name) => named(places, sourceId, name).id);
  const request = { type: "save", workflow: { ...workflow, review } } as const;
  return { on: "workflow", request } satisfies TeamEdit;
};

// The projects follow, and Mouse reviews only a change of 9 lines.
function withMouse() {
  let places = first();
  places.bots!.push(bot(4, teamId, "Mouse", "tester"));
  places = followed(places);
  for (const edit of [
    review(places, teamId, "Reader", "Mouse"),
    rule(teamId, id(4), 9),
  ])
    places = done(all(edit), places).after;
  return places;
}

test("What a project adds comes back with a bot that was left out", () => {
  let places = followed();
  const more = { type: "more", sourceId: app, bot: reader } as const;
  places = done({ ...more, more: "Read src/ first." }, places).after;
  const edit = remove(named(places, app, "Reader").id);
  places = done({ type: "here", edit }, places).after;
  const back = { type: "set", sourceId: app, bot: reader, as: "team" } as const;
  places = done(back, places).after;
  assert.equal(
    named(places, app, "Reader").instructions,
    "Be brief.\n\nRead src/ first.",
  );
});

test("What a project adds while it makes a bot its own comes back too", () => {
  let places = followed();
  const own = named(places, app, "Reader");
  const add = { type: "more", sourceId: app, bot: reader } as const;
  places = done({ ...add, more: "Read src/ first." }, places).after;
  const next = {
    ...own,
    name: "Lens",
    instructions: "Be brief.\n\nRead lib/.",
  };
  const here = { type: "here", edit: save(next), more: "Read lib/." } as const;
  places = done(here, places).after;
  assert.equal(named(places, app, "Lens").instructions, next.instructions);
  const back = { type: "set", sourceId: app, bot: reader, as: "team" } as const;
  places = done(back, places).after;
  assert.equal(named(places, app, "Reader").instructions, next.instructions);
});

test("A lower number of reviewers also removes a bot that does not fit now", () => {
  let places = withMouse();
  const mouse = theirs(places, id(4));
  const lower = {
    on: "reviewers",
    request: { type: "reviewers", sourceId: teamId, reviewers: 1 },
  } as const;
  for (const edit of [
    save({ ...mouse, kind: "implementer" }),
    lower,
    save(mouse),
  ])
    places = done(all(edit), places).after;
  for (const sourceId of [teamId, app, site])
    assert.deepEqual(steps(places, sourceId).review, ["Reader"]);
});

test("The preview says whose condition changes, and which choices go back to the owner", () => {
  const places = withMouse();
  const { projects } = done(all(rule(teamId, id(4), 5)), places);
  assert.deepEqual(
    projects.map((p) => p.rules),
    projects.map((p) => [named(places, p.sourceId, "Mouse").id]),
  );
  assert.equal(projects[0].resets, undefined);

  const empty = first();
  empty.workflows!.merging = [{ sourceId: site, by: "lead", guarded: [] }];
  const start = { type: "follow", projects: [firstStart(site, empty)] };
  const [effect] = done(start as TeamRequest, empty).projects;
  assert.equal(effect.resets, true);
});

test("The preview names what a project keeps of a bot that My team deletes", () => {
  let places = followed();
  const own = { ...named(places, app, "Reader"), name: "Lens" };
  places = done({ type: "here", edit: save(own) }, places).after;
  const edit = remove(named(places, site, "Reader").id);
  places = done({ type: "here", edit }, places).after;
  const { after, projects } = done(all(remove(reader)), places);
  assert.deepEqual(
    projects.map((p) => p.keeps),
    [[{ name: "Reader", as: "own" }], [{ name: "Reader", as: "left" }]],
  );
  assert.ok(named(after, app, "Lens"));
});

test("A reviewer that leaves its step finds its rule again", () => {
  let places = withMouse();
  for (const names of [["Reader"], ["Reader", "Mouse"]])
    places = done(all(review(places, teamId, ...names)), places).after;
  for (const sourceId of [teamId, app, site])
    assert.deepEqual(steps(places, sourceId).rules, [["Mouse", 9]]);
  // The same in a workflow of its own, while My team changes something else.
  const own = review(places, app, "Reader");
  places = done({ type: "here", edit: own }, places).after;
  const edit = save({ ...theirs(places, writer), name: "Author" });
  places = done(all(edit), places).after;
  assert.deepEqual(steps(places, app).rules, [["Mouse", 9]]);
});

test("A workflow of its own loses a step only while the bot does not fit it, and the preview says so", () => {
  let places = withMouse();
  const edit = review(places, app, "Mouse", "Reader");
  places = done({ type: "here", edit }, places).after;
  const mouse = theirs(places, id(4));
  const changed = done(all(save({ ...mouse, kind: "implementer" })), places);
  const { keeps, workflow } = changed.projects.find((p) => p.sourceId === app)!;
  assert.deepEqual([keeps, workflow.length > 0], [[], true]);
  assert.deepEqual(steps(changed.after, app).review, ["Reader"]);
  const { after } = done(all(save(mouse)), changed.after);
  assert.deepEqual(steps(after, app), steps(places, app));
});

test("The preview has no condition for a reviewer that always reviews", () => {
  const places = withMouse();
  const { projects } = done(all(review(places, teamId, "Mouse")), places);
  const { after, before } = projects[0].workflow.find((w) =>
    w.what.startsWith("When Mouse"),
  )!;
  assert.match(before!, /^Only when/);
  assert.equal(after, "Always");
});

test("Neither the order of the rules nor the rule of a bot that is gone is a difference", () => {
  let places = withMouse();
  places.bots!.push(bot(5, teamId, "Owl", "tester"));
  places = done(all(save(theirs(places, id(5)))), places).after;
  const edit = review(places, teamId, "Reader", "Mouse", "Owl");
  places = done(all(edit), places).after;
  places = done(all(rule(teamId, id(5), 7)), places).after;
  const { workflows } = places;
  const lost = { sourceId: app, botId: id(99), lines: 3 };
  for (const rules of [
    // Only those of the project.
    workflows!.rules!.toSorted((a, b) =>
      a.sourceId === app && b.sourceId === app ? -1 : 0,
    ),
    [...workflows!.rules!, lost],
  ]) {
    const now = { ...places, workflows: { ...workflows!, rules } };
    assert.equal(standing(app, now, facts)!.behind, undefined);
  }
});

test("A bot that is the project's own stays its own when it becomes My team", () => {
  let places = followed();
  const own = { ...named(places, app, "Reader"), instructions: "Mine." };
  places = done({ type: "here", edit: save(own) }, places).after;
  const { id: from, instructions, name, settings } = own;
  const bots = [{ from, id: reader, instructions, name, settings }];
  const edit = { on: "copy", request: { from: app, bots } } as const;
  const { after } = done(
    all({ ...edit, request: { ...edit.request, bots: [...bots] } }),
    places,
  );
  assert.equal(theirs(after, reader).instructions, "Mine.");
  assert.equal(linkOf(after, app)!.bots[0].as, "own");
});

test("A bot that waits does not make an edit of its project ask a tool again", () => {
  const places = followed();
  const next = theirs(places, reader);
  const settings = { ...next.settings, account: "gone" };
  const why = "Reader is signed out.";
  const held = done(all(save({ ...next, settings })), places, {
    unusable: (sourceId) => (sourceId === app ? { why } : undefined),
  }).after;
  const edit = save({ ...named(held, app, "Reader"), instructions: "New." });
  const { after } = done(all(edit, "More."), held, {
    unusable: (_, __, held) =>
      held ? { why: held } : { why: "It is silent.", unsure: true },
  });
  assert.equal(linkOf(after, app)!.bots[1].held, why);
  assert.equal(theirs(after, reader).settings.account, "gone");
});

test("A new bot whose name is taken waits, and the owner can leave it out there", () => {
  const places = followed();
  const add = all(save(bot(9, teamId, "rat", "documenter")));
  const { after, projects } = done(add, places);
  assert.deepEqual(
    projects.map((p) => p.held.map((h) => h.why.split(".")[0])),
    [["app already has another bot with the name rat"], []],
  );
  assert.equal(names(after, site).includes("rat"), true);
  assert.equal(done(add, after).asks, false);
  const set = { type: "set", sourceId: app, bot: id(9) } as const;
  const { after: without } = done({ ...set, as: "left" }, after);
  assert.equal(linkOf(without, app)!.bots.at(-1)!.as, "left");
  // It comes once the name is free.
  const own = { ...named(after, app, "Rat"), name: "Vole" };
  const free = {
    ...after,
    bots: after.bots!.map((b) => (b.id === own.id ? own : b)),
  };
  const update = done({ type: "update" }, free, {
    unusable: (_, __, held) => (held ? { why: held } : undefined),
  });
  assert.equal(names(update.after, app).includes("rat"), true);
});

test("An older release can replace My team, and its bots are found again", () => {
  const places = followed();
  const team = botsOf(places.bots, teamId);
  const bots = [
    ...places.bots!.filter((b) => b.sourceId !== teamId),
    ...team.map((b, i) => ({ ...b, id: id(90 + i) })),
  ];
  const lost = { ...places, bots };
  assert.match(standing(app, lost, facts)!.stuck!, /two bots with the name/);
  const found = { ...lost, follows: relinked(places.follows!, bots) };
  const { stuck, bots: lines } = standing(app, found, facts)!;
  assert.equal(stuck, undefined);
  assert.deepEqual(
    lines.map((l) => l.bot?.name),
    ["Writer", "Reader", "Judge"],
  );
  const edit = save({ ...theirs(found, id(91)), instructions: "New." });
  assert.equal(
    named(done(all(edit), found).after, app, "Reader").instructions,
    "New.",
  );
});

test("The preview says that the Chief of Staff starts to answer blocked agents", () => {
  const places = first();
  places.workflows!.answering = [{ sourceId: app, by: "lead" }];
  const request = {
    type: "follow",
    projects: [firstStart(app, places)],
  } as const;
  const { after, projects } = done(
    { ...request, projects: [...request.projects] },
    places,
  );
  assert.equal(projects[0].answers, true);
  const edit = save({ ...theirs(after, reader), instructions: "New." });
  assert.equal(done(all(edit), after).projects[0].answers, undefined);
});

test("The Architect of My team goes to the projects, and the choice of who approves does not", () => {
  const places = first();
  places.bots!.push(bot(5, teamId, "Sage", "architect"));
  const { workflow } = teamAt(teamId, places);
  const request = { type: "save", workflow: { ...workflow, design: id(5) } };
  const edit = { on: "workflow", request } as TeamEdit;
  const [before, after] = [places, done(all(edit), places).after].map(
    (places) => {
      places.workflows!.approving = [app, site].map((sourceId) => ({
        ...{ sourceId, by: "you" },
      }));
      return followed(places);
    },
  );
  assert.equal(teamAt(site, before).workflow.design, undefined);
  for (const sourceId of [app, site])
    assert.equal(
      teamAt(sourceId, after).workflow.design,
      named(after, sourceId, "Sage").id,
    );
  // An empty project starts with the default. The other one keeps what the owner chose.
  assert.deepEqual(after.workflows!.approving, [{ sourceId: app, by: "you" }]);
});

test("A project without a code service hears nothing of GitHub or of a pull request", () => {
  const start = first();
  start.workflows!.places = [
    { sourceId: teamId, in: "github", summary: false },
  ];
  const request: TeamRequest = {
    type: "follow",
    projects: [firstStart(app, start)],
  };
  const whatOf = (more?: Partial<Facts>) => {
    const { projects } = done(request, start, more);
    const { bots, workflow } = projects[0];
    return [...bots.flatMap((b) => b.what), ...workflow].map((d) => d.what);
  };
  const onlyThere = [
    "A pull request has conflicts",
    "A pull request opens",
    "If CI failed",
    "Open the pull request without asking me",
    "Posts on GitHub",
    "Where the bots review",
  ];
  const [there, here] = [
    whatOf(),
    whatOf({ repositoryOf: () => folderRepository(app) }),
  ];
  assert.deepEqual(
    there.filter((what) => !here.includes(what)).toSorted(),
    onlyThere.filter((what) => there.includes(what)),
  );
  assert.ok(there.includes("Posts on GitHub"), there.join());
  assert.ok(here.includes("The work is committed"), here.join());
  assert.deepEqual(whatOf({ repositoryOf: () => undefined }), here);
  // Also when both review in Ducky, where a summary goes to the pull request.
  start.workflows!.places = [
    { sourceId: teamId, in: "ducky", summary: true },
    { sourceId: app, in: "ducky", summary: false },
  ];
  const summary = "Add a summary to the pull request";
  assert.ok(whatOf().includes(summary));
  assert.ok(!whatOf({ repositoryOf: () => undefined }).includes(summary));
  // The same for what the project changes itself later.
  const { after } = done(request, start);
  const mine = after.bots!.map((b) =>
    b.sourceId === app && b.name === "Reader" ? { ...b, comments: false } : b,
  );
  const link = after.follows!.find((f) => f.sourceId === app)!;
  const own = {
    ...after,
    bots: mine,
    follows: [
      { ...link, bots: link.bots.map((b) => ({ ...b, as: "own" as const })) },
    ],
  };
  const changed = (more: Partial<Facts> = {}) =>
    standing(app, own, { ...facts, ...more })!.bots.flatMap((b) =>
      b.differences.map((d) => d.what),
    );
  assert.deepEqual(changed(), ["Posts on GitHub"]);
  assert.deepEqual(changed({ repositoryOf: () => undefined }), []);
});
