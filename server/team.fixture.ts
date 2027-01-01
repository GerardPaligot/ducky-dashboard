import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { botsOf } from "../shared/bots.ts";
import { outcomeOf, type Outcome } from "../shared/follow.ts";
import { firstStart } from "../shared/follow-start.ts";
import { linkOf, type Facts } from "../shared/follow-sync.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  teamAnswer,
  teamId,
  type FollowStart,
  type TeamEdit,
  type TeamRef,
  type TeamRequest,
  type TeamSaved,
} from "../shared/schema/team.ts";
import {
  originals,
  placed,
  replacedBy,
  stable,
  teamAt,
  type Places,
} from "../shared/team.ts";
import { setMerger } from "./final.fixture.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

export const architect = uuid(40);
export const assistant = uuid(41);

export const post = async (w: World, path: string, body: unknown) => {
  const answer = await w.post(path, body);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
};

export const send = (w: World, request: unknown) => w.post("team", request);

// What the page knows of the projects. It cannot ask a tool.
export const factsOf = ({ projects = [] }: Snapshot): Facts => {
  const of = (id: string) => projects.find((p) => p.sourceId === id);
  return {
    isHere: (id) => !!of(id),
    nameOf: (id) => of(id)?.name ?? id,
    repositoryOf: (id) => of(id)?.repository,
    unusable: (_, __, held) => (held ? { why: held } : undefined),
  };
};

// What the page shows before the click.
export function preview(now: Snapshot, request: TeamRequest): Outcome {
  const outcome = outcomeOf(request, now, factsOf(now));
  assert.ok(!("problem" in outcome), JSON.stringify(outcome));
  return outcome;
}

// The request of a click, with what the page showed.
export const clicked = (now: Snapshot, request: TeamRequest): TeamRequest =>
  ["all", "follow", "set", "update"].includes(request.type)
    ? ({ ...request, seen: preview(now, request).seen } as TeamRequest)
    : request;

// Everything that a change of My team can write. The order of the places shows nothing,
// and each side gives a new bot an ID of its own.
export function shown({
  bots,
  follows,
  limits,
  teams,
  workflows,
}: Places | TeamSaved) {
  const links = (follows ?? []).flatMap(({ bots, sourceId }) =>
    bots.map(({ from, id }) => [id, `${from} in ${sourceId}`]),
  );
  const list = (all: object[] = []) =>
    all
      .map((one) =>
        links.reduce(
          (text, [id, name]) => text.replaceAll(id, name),
          stable(one),
        ),
      )
      .sort();
  return {
    ...{ bots: list(bots), follows: list(follows), teams: list(teams) },
    limits: list(limits?.projects),
    ...{ saved: list(workflows?.saved), rules: list(workflows?.rules) },
    ...{ places: list(workflows?.places), merging: list(workflows?.merging) },
    answering: list(workflows?.answering),
  };
}

// One click of the owner. What the page computed is what Ducky saved and answers.
export async function change(w: World, request: TeamRequest) {
  const before = await w.read();
  const expected = preview(before, request);
  const answer = await send(w, clicked(before, request));
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const parsed = teamAnswer.parse(answer.body);
  assert.ok("saved" in parsed, JSON.stringify(answer.body));
  const after = await w.read();
  assert.deepEqual(shown(after), shown(expected.after));
  assert.deepEqual(shown(parsed.saved), shown(after));
  return expected;
}

export const all = (edit: TeamEdit): TeamRequest => ({ type: "all", edit });

export const saving = (...bots: Bot[]): TeamEdit => ({
  on: "bots",
  request: { type: "save", bots },
});

export const deleting = (id: string): TeamEdit => ({
  on: "bots",
  request: { type: "delete", id },
});

// The bots of a project become a team, as the form sends them. `edit` changes a bot, and
// leaves it out when it returns nothing.
export function copying(
  now: Snapshot,
  from: string,
  edit: (bot: Bot) => Partial<Bot> | undefined = () => ({}),
  to: TeamRef = teamId,
) {
  const ids = replacedBy(from, to, now);
  const bots = originals(from, to, now).flatMap((bot) => {
    const changed = edit(bot);
    if (!changed) return [];
    const { instructions, name, settings } = { ...bot, ...changed };
    const id = ids.get(bot.id) ?? crypto.randomUUID();
    return [{ from: bot.id, id, instructions, name, settings }];
  });
  return { on: "copy", request: { from, to, bots } } satisfies TeamEdit;
}

export async function copy(w: World, edited?: Parameters<typeof copying>[2]) {
  const edit = copying(await w.read(), w.root, edited);
  await change(w, all(edit));
  return edit.request;
}

export const without =
  (...ids: string[]) =>
  (bot: Bot) =>
    ids.includes(bot.id) ? undefined : {};

export const start = async (
  w: World,
  sourceId: string,
  edit: (line: FollowStart["bots"][number]) => object = () => ({}),
  team: TeamRef = teamId,
): Promise<FollowStart> => {
  const first = firstStart(sourceId, team, await w.read());
  return {
    ...first,
    bots: first.bots.map((line) => ({ ...line, ...edit(line) })),
  };
};

export const follow = async (w: World, ...sourceIds: string[]) =>
  change(w, {
    type: "follow",
    team: teamId,
    projects: await Promise.all(sourceIds.map((id) => start(w, id))),
  });

// What the owner sees of one place, without the bots that are deleted.
export const at = async (w: World, sourceId: string) =>
  teamAt(sourceId, await w.read());

export const bot = async (w: World, sourceId: string, name: string) => {
  const found = botsOf((await w.read()).bots, sourceId).find(
    (b) => b.name === name,
  );
  assert.ok(found, `${name} is not there.`);
  return found;
};

export const names = async (w: World, sourceId: string) =>
  (await at(w, sourceId)).bots.map((b) => b.name);

// The names of the bots that review in a place.
export async function reviewers(w: World, sourceId: string) {
  const { bots, workflow } = await at(w, sourceId);
  return (workflow.review ?? []).map(
    (id) => bots.find((b) => b.id === id)!.name,
  );
}

// These places have all that My team has, and nothing else.
export async function sameAsTeam(w: World, ...sourceIds: string[]) {
  const now = await w.read();
  const team = teamAt(teamId, now);
  for (const sourceId of sourceIds) {
    const links = linkOf(now, sourceId)!.bots;
    const idOf = (id: string) => links.find((l) => l.from === id)?.id;
    const { bots, ...work } = teamAt(sourceId, now);
    assert.deepEqual(
      new Set(bots),
      new Set(team.bots.map((b) => ({ ...b, id: idOf(b.id)!, sourceId }))),
    );
    const { bots: _, ...theirs } = team;
    const json = (value: object) => JSON.parse(JSON.stringify(value));
    assert.deepEqual(json(work), json(placed(theirs, sourceId, idOf)));
  }
}

// Nothing of the bots and their workflows changes, in any place.
export async function refused(
  w: World,
  ask: () => ReturnType<World["post"]>,
  status: number,
  error: RegExp | string,
) {
  const before = shown(await w.read());
  const answer = await ask();
  assert.equal(answer.status, status, JSON.stringify(answer.body));
  if (typeof error === "string") assert.equal(answer.body.error, error);
  else assert.match(answer.body.error, error);
  assert.deepEqual(shown(await w.read()), before);
}

export const paseo = (w: World): ToolReads =>
  w.services.orchestrators.find((o) => o.id === "paseo")!;

// Two requests get past their first checks before one of them is saved.
export function together(w: World) {
  const { accounts } = paseo(w);
  let waiting = 0;
  let open = () => {};
  const both = new Promise<void>((resolve) => (open = resolve));
  paseo(w).accounts = async (provider) => {
    if (++waiting === 2) open();
    await both;
    return accounts(provider);
  };
}

// A project that uses everything that My team can have, and what stays in each project.
export async function teamWorld(t: TestContext) {
  const w = await world(t, {
    ...{ ...automatic, review: [2, 5, 6].map(uuid), fix: uuid(3) },
    ...{ final: lead, ci: uuid(4), conflicts: uuid(4) },
  });
  w.state.models = ["sample-model", "other-model"].map((id) => ({
    ...{ id, model: id, thinkingOptionIds: ["high"] },
  }));
  const more: Bot[] = [
    {
      ...{ ...w.bots[0], id: architect, name: "Planner", kind: "architect" },
      ...{ picture: "turtle", format: "# Goal" },
      settings: {
        ...w.bots[0].settings,
        ...{ model: "sample-model", reasoning: "high" },
      },
    },
    {
      ...{ ...w.bots[0], id: assistant, name: "Guide", kind: "assistant" },
      ...{ instructions: "", createsIssues: true },
    },
  ];
  await post(w, "bots", { type: "save", bots: more });
  w.bots.push(...more);
  await post(w, "workflows", {
    ...{ type: "rule", sourceId: w.root, botId: uuid(5) },
    rule: { files: ["src/"], lines: 20 },
  });
  await w.limit({ type: "reviewers", sourceId: w.root, reviewers: 4 });
  await w.limit({ type: "project", sourceId: w.root, running: 2 });
  await setMerger(w, "lead");
  await post(w, "workflows", {
    ...{ type: "guard", sourceId: w.root, guarded: ["deploy/"] },
  });
  return w;
}

// My team, and another project that has nothing yet.
export async function withTeam(t: TestContext) {
  const w = await teamWorld(t);
  const { bots } = await copy(w);
  const other = (await w.addProject()).sourceId;
  // The bot of My team that is a copy of this one.
  const inTeam = (id: string) => bots.find((b) => b.from === id)!.id;
  return { w, other, inTeam };
}

// Both projects follow My team. The first one gave it its bots.
export async function followed(t: TestContext) {
  const made = await withTeam(t);
  await follow(made.w, made.w.root, made.other);
  return made;
}

export const work = "team-00000000-0000-4000-8000-000000000001";

// The first project follows My team, and the other one follows a team whose bots have other
// names and another account.
export async function twoTeams(t: TestContext) {
  const { w, other } = await withTeam(t);
  await follow(w, w.root);
  w.state.otherAccounts = ["second"];
  const { request } = copying(
    await w.read(),
    teamId,
    ({ name, settings }) => ({
      name: "Client " + name,
      settings: { ...settings, account: "second" },
    }),
    work,
  );
  const team = { id: work, name: "Client work" } as const;
  await change(w, { type: "create", team, copy: request });
  await join(w, work, other);
  return { w, other };
}

// These projects go to a team.
export const join = async (w: World, team: TeamRef, ...sourceIds: string[]) =>
  change(w, {
    ...{ type: "follow", team },
    projects: await Promise.all(
      sourceIds.map((id) => start(w, id, undefined, team)),
    ),
  });

// The rows as they are saved.
export function rowsOf(w: World, table: string) {
  const db = new DatabaseSync(w.dbPath);
  try {
    return db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  } finally {
    db.close();
  }
}

// Everything that Ducky saved about these projects and teams.
export const savedOf = (w: World, ...ids: string[]) =>
  [
    ...["bots", "follows", "teamFollows", "workflows", "reviewRules"],
    ...["reviewPlaces", "projectLimits", "merging", "answering", "approving"],
  ].map((table) => [
    table,
    rowsOf(w, table).filter((row) => {
      const { sourceId } = JSON.parse(String(row.record ?? "{}"));
      return ids.includes(String(row.sourceId ?? sourceId));
    }),
  ]);
