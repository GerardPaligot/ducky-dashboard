import { codeName } from "../services/index.ts";
import { hasCode } from "./tasks.ts";
// How the projects follow My team. Their bots and their workflow stay in the usual tables,
// so nothing that starts an agent knows about this. A change of My team computes them all
// again, and the page, the server and the demo share this computation: what the page shows
// before the click is what the server then saves.
import { botsOf, deletedBot, formatExcess, namesake } from "./bots.ts";
import {
  editProblem,
  placeOfEdit,
  withEdit,
  type ReviewersEdit,
  type WorkEdit,
} from "./edits.ts";
import { answererOf, choiceOf, withoutFirst } from "./blocked.ts";
import { mergingOf } from "./final.ts";
import { placeDifferences, reviewPlaceOf } from "./local.ts";
import { limitsOf, reviewersName } from "./limits.ts";
import { conditionOf } from "./rules.ts";
import { fitsKind, type Bot } from "./schema/bots.ts";
import { kindOf } from "./schema/kinds.ts";
import { profileOf } from "./schema/profiles.ts";
import { instructionLimit } from "./schema/launch.ts";
import {
  teamId,
  type CopyRequest,
  type Difference,
  type Following,
  type FollowStart,
  type TeamEdit,
  type TeamEffect,
  type TeamLink,
  type TeamRequest,
} from "./schema/team.ts";
import { orchestratorNames } from "./schema/tools.ts";
import { toolName } from "./tool-names.ts";
import {
  author,
  type TriggerId,
  type Worker,
  type Workflow,
} from "./schema/workflows.ts";
import {
  conditionsOf,
  copyOf,
  fingerprint,
  pairs,
  placed,
  stable,
  teamAt,
  teamName,
  withWork,
  type Places,
  type Team,
} from "./team.ts";
import {
  titleAt,
  triggersFor,
  workersAt,
  workflowOf,
} from "./workflows-bots.ts";
import { approverOf, answersItself } from "./workflows-deciders.ts";
import { authorName } from "./workflows-words.ts";

// What only the caller knows about the projects.
export type Facts = {
  // Whether this checkout is in Ducky. One that is not is never changed.
  isHere(sourceId: string): boolean;
  nameOf(sourceId: string): string;
  // Absent when nothing says which one it is.
  repositoryOf(sourceId: string): string | undefined;
  // Why this bot of My team cannot use its setup in this project. `held` is the reason that
  // it already has, while My team did not change this setup. `unsure` when a tool did not
  // answer, and then nothing changes.
  unusable(
    sourceId: string,
    bot: Bot,
    held?: string,
  ): { why: string; unsure?: true } | undefined;
};

export type Outcome = {
  after: Places;
  projects: TeamEffect[];
  // Whether the owner must see this before it is saved.
  asks: boolean;
  // Changes with everything that the owner saw before the click.
  seen: string;
};

export type NotPossible = { problem: string; status: 403 | 409 | 502 };

class Stop extends Error {
  status: NotPossible["status"];
  constructor(problem: string, status: NotPossible["status"] = 409) {
    super(problem);
    this.status = status;
  }
}

export const changedMeanwhile =
  "My team or one of these projects changed since you opened this. Check it again.";

export const linkOf = ({ follows }: Places, sourceId: string) =>
  follows?.find((f) => f.sourceId === sourceId);

export const followersOf = (
  { follows = [] }: Places,
  { isHere }: Pick<Facts, "isHere">,
) => follows.filter((f) => isHere(f.sourceId));

// The instructions of a bot that follows, in a project that adds some.
export const joined = (instructions: string, more = "") =>
  [instructions, more].filter((text) => text.trim()).join("\n\n");

// How an edit is saved. "plain" is the request of its form, as without My team. "here"
// changes only the project, and there is nothing to ask. "ask" is for the owner to decide,
// or to confirm.
export function wayOf(
  edit: TeamEdit,
  places: Places,
  facts: Pick<Facts, "isHere">,
): "plain" | "here" | "ask" {
  const sourceId = placeOfEdit(edit, places);
  if (!sourceId) return "plain";
  if (sourceId === teamId)
    return followersOf(places, facts).length ? "ask" : "plain";
  const link = facts.isHere(sourceId) ? linkOf(places, sourceId) : undefined;
  if (!link) return "plain";
  if (edit.on !== "bots") return link.ownWorkflow ? "plain" : "ask";
  const { request } = edit;
  if (request.type === "rename") return "ask";
  const linked = (id: string) =>
    link.bots.find((l) => l.id === id && l.as !== "left");
  if (request.type === "save")
    return request.bots.some((b) => linked(b.id) && !linked(b.id)!.as)
      ? "ask"
      : "plain";
  const own = linked(request.id);
  return !own ? "plain" : own.as ? "here" : "ask";
}

const yes = (value?: boolean) => (value ? "Yes" : "No");

const only = (what: string, a?: string, b?: string): Difference[] =>
  a === b ? [] : [{ what, before: a, after: b }];

// Without the two texts, because they are long.
const text = (what: string, a = "", b = ""): Difference[] =>
  a === b ? [] : [{ what }];

// Without a code service, a bot posts nowhere.
export function botDifferences(a: Bot, b: Bot, stays = false): Difference[] {
  const { settings: from } = a;
  const { settings: to } = b;
  return [
    ...only("Name", a.name, b.name),
    ...only("Picture", a.picture, b.picture),
    ...only("Kind", kindOf(a.kind).name, kindOf(b.kind).name),
    ...only(
      "Tool",
      orchestratorNames[from.orchestrator],
      orchestratorNames[to.orchestrator],
    ),
    ...only("Provider", toolName(from), toolName(to)),
    // Its ID says nothing to the owner, and only `/api/accounts` gives its name.
    ...text("Account", from.account, to.account),
    ...only("Model", from.model ?? "Default", to.model ?? "Default"),
    ...only(
      "Reasoning",
      from.reasoning ?? "Default",
      to.reasoning ?? "Default",
    ),
    ...text("Instructions", a.instructions, b.instructions),
    ...(stays
      ? []
      : only("Posts on " + codeName(), yes(a.comments), yes(b.comments))),
    ...only("Can create issues", yes(a.createsIssues), yes(b.createsIssues)),
    ...text("Format of the design", a.format, b.format),
  ];
}

// Whether the work of this folder stays on this Mac. Its source then has no repository.
export function staysIn(
  { repositoryOf }: Pick<Facts, "repositoryOf">,
  sourceId: string,
) {
  const repository = repositoryOf(sourceId);
  return !repository || !hasCode({ repository });
}

// The two can be about different places, so this compares the names of their bots. What needs
// a pull request changes nothing where the work stays on this Mac.
export function workDifferences(
  a: Team,
  b: Team,
  stays: boolean,
): Difference[] {
  const nameIn = ({ bots }: Team, worker?: Worker) =>
    worker === author
      ? authorName
      : (bots.find((bot) => bot.id === worker)?.name ?? "Nobody");
  const at = (team: Team, id: TriggerId) =>
    workersAt(id, team.workflow)
      .map((worker) => {
        const use = team.workflow.uses?.[worker];
        return nameIn(team, worker) + (use ? ` (${profileOf(use).use})` : "");
      })
      .join(", ") || "Nobody";
  const when = (team: Team, name: string) => {
    const bot = team.bots.find(
      (one) => one.name === name && team.workflow.review?.includes(one.id),
    );
    const rule = conditionsOf(team).find((c) => c.bot === bot)?.rule;
    return (
      bot && { rule, says: rule ? "Only when " + conditionOf(rule) : "Always" }
    );
  };
  const both = (b.workflow.review ?? []).map((id) => nameIn(b, id));
  return [
    ...only(
      "Workflow",
      a.workflow.on ? "On" : "Off",
      b.workflow.on ? "On" : "Off",
    ),
    ...(stays
      ? []
      : only(
          "The pull request opens by itself",
          yes(a.workflow.openPR),
          yes(b.workflow.openPR),
        )),
    ...triggersFor(stays).flatMap(({ id }) =>
      only(titleAt(id), at(a, id), at(b, id)),
    ),
    ...(stays
      ? []
      : only(
          "Who fixes a failed CI",
          nameIn(a, a.workflow.ci ?? author),
          nameIn(b, b.workflow.ci ?? author),
        )),
    ...only(reviewersName, String(a.reviewers), String(b.reviewers)),
    ...both.flatMap((name): Difference[] => {
      const [was, is] = [when(a, name), when(b, name)];
      if (!was || !is) return [];
      const what = `When ${name} reviews`;
      const same =
        stable([was.rule?.files, was.rule?.lines]) ===
        stable([is.rule?.files, is.rule?.lines]);
      // Two lists can read the same.
      return same
        ? []
        : was.says === is.says
          ? [{ what }]
          : [{ what, before: was.says, after: is.says }];
    }),
    ...placeDifferences(a.place, b.place, stays),
  ];
}

// A team whose bots have other names, so that a new name alone is no other workflow.
const renamed = (team: Team, nameOf: (id: string) => string | undefined) => ({
  ...team,
  bots: team.bots.map((bot) => ({ ...bot, name: nameOf(bot.id) ?? bot.name })),
});

// Whether a workflow is the same in every part, also in one that no sentence names.
function sameWork(a: Omit<Team, "bots">, b: Omit<Team, "bots">) {
  const textOf = ({ place, reviewers, rules, workflow }: Omit<Team, "bots">) =>
    // The order of the rules means nothing, and a new one goes to the end.
    stable([place, reviewers, rules.map(stable).sort(), workflow]);
  return textOf(a) === textOf(b);
}

const withLink = (places: Places, link: Following): Places => ({
  ...places,
  follows: [
    ...(places.follows ?? []).filter((f) => f.sourceId !== link.sourceId),
    link,
  ],
});

const withBot = (places: Places, bot: Bot): Places => {
  const { bots = [] } = places;
  return {
    ...places,
    bots: bots.some((b) => b.id === bot.id)
      ? bots.map((b) => (b.id === bot.id ? bot : b))
      : [...bots, bot],
  };
};

// Without the steps and the rules of the bots that are gone. One that only does not fit its
// step now keeps it, as in a project that does not follow, and has it again if it fits later.
function settled(places: Places, sourceId: string) {
  const { limits, workflows } = places;
  const own = new Set(botsOf(places.bots, sourceId).map((b) => b.id));
  return withWork(
    places,
    placed(
      {
        workflow: workflowOf(workflows?.saved, sourceId),
        reviewers: limitsOf(limits, sourceId).reviewers,
        rules: (workflows?.rules ?? []).filter((r) => r.sourceId === sourceId),
        place: reviewPlaceOf(workflows?.places, sourceId),
      },
      sourceId,
      (id) => (own.has(id) ? id : undefined),
    ),
  );
}

// Gives a project what it follows. `before` is what My team was, to tell a bot that the
// owner just deleted from one that an older release lost.
function sync(
  places: Places,
  link: Following,
  before: Team,
  facts: Facts,
  // Only these bots of My team. Absent for all of them.
  some?: string[],
): Places {
  const { sourceId, ownWorkflow } = link;
  const team = teamAt(teamId, places);
  let next = withoutFirst(places, sourceId);
  for (const { as, from, id } of link.bots) {
    if (team.bots.some((b) => b.id === from) || as) continue;
    const own = botsOf(next.bots, sourceId).find((b) => b.id === id);
    if (own && before.bots.some((b) => b.id === from))
      next = withBot(next, deletedBot(own));
  }
  const bots = team.bots.map((bot): TeamLink => {
    const linked = link.bots.find((l) => l.from === bot.id);
    const known: TeamLink = linked ?? {
      ...{ from: bot.id, id: crypto.randomUUID() },
    };
    if (known.as || (some && !some.includes(bot.id))) return known;
    const { held, ...rest } = known;
    const own = botsOf(next.bots, sourceId);
    const row = own.find((b) => b.id === known.id);
    const taken = `${facts.nameOf(sourceId)} already has another bot with the name ${bot.name}. Change one of the two names, or leave the bot of ${teamName} out of this project.`;
    // The other projects can have a new bot, and the owner decides later about this one.
    // At the start, the form lets the owner decide first.
    if (!row && (!linked || held)) {
      const others = own.filter(
        (b) => !link.bots.some((l) => l.id === b.id && !l.as),
      );
      if (namesake(others, { ...bot, id: known.id, sourceId }))
        return { ...rest, held: taken };
    }
    const was = held === taken ? undefined : held;
    const same = stable(row?.settings) === stable(bot.settings);
    const old = before.bots.find((b) => b.id === bot.id);
    const unchanged = stable(old?.settings) === stable(bot.settings);
    const reason = same
      ? undefined
      : facts.unusable(sourceId, bot, unchanged ? was : undefined);
    if (reason?.unsure)
      throw new Stop(`${reason.why} Nothing was changed in any project.`, 502);
    // It never had a setup here, so the workflow goes on without it.
    if (reason && !row) return { ...rest, held: reason.why };
    const { was: _, alike: __, ...shape } = bot;
    const instructions = joined(bot.instructions, known.more);
    const excess = instructions.length - instructionLimit.project;
    if (excess > 0)
      throw new Stop(
        `The instructions of ${bot.name} are ${excess} characters too long together with those that ${facts.nameOf(sourceId)} adds. Shorten one of the two.`,
      );
    next = withBot(next, {
      ...{ ...shape, id: known.id, sourceId, instructions },
      settings: reason ? row!.settings : bot.settings,
    });
    return reason ? { ...rest, held: reason.why } : rest;
  });
  next = withLink(next, { ...link, bots });
  if (!ownWorkflow)
    next = withWork(
      next,
      placed(team, sourceId, (from) => bots.find((l) => l.from === from)?.id),
    );
  next = settled(next, sourceId);
  check(next, sourceId, facts);
  return next;
}

function checkFormat(bot: Bot, sourceId: string, facts: Facts) {
  const repository = facts.repositoryOf(sourceId);
  const excess = repository ? formatExcess(bot, repository) : 0;
  if (excess)
    throw new Stop(
      `The format of the design of ${bot.name} is ${excess} characters too long for ${facts.nameOf(sourceId)}. Shorten it.`,
    );
}

// Why the bots of a project cannot be together.
function check(places: Places, sourceId: string, facts: Facts) {
  const links = linkOf(places, sourceId)?.bots ?? [];
  for (const bot of botsOf(places.bots, sourceId)) {
    if (!links.some((l) => l.id === bot.id && !l.as)) continue;
    const other = namesake(places.bots!, bot);
    if (other)
      throw new Stop(
        `${facts.nameOf(sourceId)} has two bots with the name ${bot.name}. Change one of the names first.`,
      );
    checkFormat(bot, sourceId, facts);
  }
}

// The same change in My team, when the owner wants the one of a project everywhere. Only
// what differs from the project goes there, because a project can miss a bot or keep an
// older setup.
function toTeam(edit: TeamEdit, link: Following, places: Places): TeamEdit {
  const alone = `This bot is only in this project, so ${teamName} cannot have this change. Choose “Only here”.`;
  const back = (id: string) => {
    const known = link.bots.find((l) => l.id === id && l.as !== "left");
    if (!known) throw new Stop(alone);
    return known.from;
  };
  const team = teamAt(teamId, places);
  const project = teamAt(link.sourceId, places);
  if (edit.on === "bots") {
    const { request } = edit;
    if (request.type === "rename") throw new Stop(changedMeanwhile);
    if (request.type === "delete")
      return { on: "bots", request: { type: "delete", id: back(request.id) } };
    const bots = request.bots.map((next) => {
      const from = back(next.id);
      const now = project.bots.find((b) => b.id === next.id);
      const old = team.bots.find((b) => b.id === from);
      if (!now || !old) throw new Stop(changedMeanwhile);
      const { was: _, alike: __, deleted: ___, ...result } = { ...old };
      const { instructions } = next;
      for (const key of [
        ...["name", "picture", "kind", "settings"],
        ...["comments", "createsIssues", "format"],
      ] as (keyof typeof next)[])
        if (stable(next[key]) !== stable(now[key]))
          Object.assign(result, { [key]: next[key] });
      if (!fitsKind(result)) throw new Stop(changedMeanwhile);
      return { ...result, instructions };
    });
    return { on: "bots", request: { type: "save", bots } };
  }
  if (edit.on === "reviewers") {
    const request = edit.request as ReviewersEdit;
    return { on: "reviewers", request: { ...request, sourceId: teamId } };
  }
  if (edit.on === "copy") return edit;
  const request = edit.request as WorkEdit;
  if (request.type === "place")
    return { on: "workflow", request: { ...request, sourceId: teamId } };
  if (request.type === "rule")
    return {
      on: "workflow",
      request: { ...request, sourceId: teamId, botId: back(request.botId) },
    };
  const { workflow: next } = request;
  const { workflow: now } = project;
  const workflow: Workflow = { ...team.workflow };
  if (next.on !== now.on) workflow.on = next.on;
  if (next.openPR !== now.openPR) workflow.openPR = next.openPR;
  for (const key of ["fix", "conflicts"] as const)
    if (next[key] !== now[key])
      workflow[key] =
        next[key] && next[key] !== author ? back(next[key]) : next[key];
  for (const key of ["design", "final", "ci"] as const)
    if (next[key] !== now[key]) workflow[key] = next[key] && back(next[key]);
  const [is, was] = [next.review ?? [], now.review ?? []];
  const gone = was.filter((id) => !is.includes(id)).map(back);
  const added = is.filter((id) => !was.includes(id)).map(back);
  const review = [
    ...(workflow.review ?? []).filter((id) => !gone.includes(id)),
    ...added,
  ];
  workflow.review = review.length ? [...new Set(review)] : undefined;
  const uses = { ...workflow.uses };
  for (const id of new Set([...is, ...was])) {
    const use = next.uses?.[id];
    if (use === now.uses?.[id]) continue;
    if (use) uses[back(id)] = use;
    else delete uses[back(id)];
  }
  workflow.uses = Object.keys(uses).length ? uses : undefined;
  return { on: "workflow", request: { type: "save", workflow } };
}

// The link of one bot after the owner chose if it follows.
const linkedAs = (link: Following, id: string, as?: TeamLink["as"]) => ({
  ...link,
  bots: link.bots.map(({ held, ...l }) =>
    l.id === id ? { ...l, as } : { ...l, held },
  ),
});

const withMore = (link: Following, id: string, more: string) => ({
  ...link,
  bots: link.bots.map((l) =>
    l.id === id ? { ...l, more: more.trim() || undefined } : l,
  ),
});

// The change of one project. What it changes does not follow any more.
function changeHere(
  { edit, more }: Extract<TeamRequest, { type: "here" }>,
  places: Places,
  facts: Facts,
): Places {
  const sourceId = placeOfEdit(edit, places);
  // The same request already deleted this bot.
  if (!sourceId) return places;
  let link = linkOf(places, sourceId);
  if (!link || edit.on === "copy") throw new Stop(changedMeanwhile);
  const problem = editProblem(edit, places);
  if (problem) throw new Stop(problem);
  if (edit.on !== "bots") link = { ...link, ownWorkflow: true };
  else if (edit.request.type === "delete")
    link = linkedAs(link, edit.request.id, "left");
  else if (edit.request.type === "rename") throw new Stop(changedMeanwhile);
  else
    for (const bot of edit.request.bots) {
      checkFormat(bot, sourceId, facts);
      link = linkedAs(link, bot.id, "own");
      if (more !== undefined) link = withMore(link, bot.id, more);
    }
  return settled(withLink(withEdit(places, edit), link), sourceId);
}

function begin(
  { bots, ownWorkflow, sourceId }: FollowStart,
  places: Places,
  facts: Facts,
): Places {
  const team = teamAt(teamId, places);
  const own = botsOf(places.bots, sourceId);
  const taken = bots.flatMap((b) => b.id ?? []);
  if (
    !team.bots.length ||
    bots.length !== team.bots.length ||
    new Set(taken).size !== taken.length ||
    team.bots.some(({ id, kind }) => {
      const line = bots.find((b) => b.from === id);
      return (
        !line ||
        (line.id && !own.some((b) => b.id === line.id && b.kind === kind))
      );
    })
  )
    throw new Stop(changedMeanwhile);
  const earlier = linkOf(places, sourceId)?.bots;
  const idBefore = (from: string) => earlier?.find((l) => l.from === from)?.id;
  const link: Following = {
    sourceId,
    // The same request again gives the same bots.
    bots: bots.map(({ from, id, keep }) => ({
      ...{ from, id: id ?? idBefore(from) ?? crypto.randomUUID() },
      ...(keep && { as: id ? "own" : "left" }),
    })),
    ownWorkflow,
  };
  let next = places;
  // A project whose bots were all deleted can still let Ducky merge. The final check of My
  // team would then do it, and nobody chose that. For the blocked agents, it does as My team,
  // and who approves its designs starts with the default again.
  if (!own.length && next.workflows) {
    const { answering, approving, merging } = next.workflows;
    next = {
      ...next,
      workflows: {
        ...next.workflows,
        merging: merging?.map((m) =>
          m.sourceId === sourceId && m.by !== "you"
            ? { sourceId, by: "you" as const, guarded: m.guarded }
            : m,
        ),
        answering: answering?.filter(
          (a) => a.sourceId !== sourceId || a.by === "you",
        ),
        approving: approving?.filter((a) => a.sourceId !== sourceId),
      },
    };
  }
  return sync(withLink(next, link), link, team, facts);
}

function effectOf(
  sourceId: string,
  before: Places,
  after: Places,
  facts: Facts,
): TeamEffect {
  const stays = staysIn(facts, sourceId);
  const [was, is] = [teamAt(sourceId, before), teamAt(sourceId, after)];
  const team = teamAt(teamId, after);
  const [oldTeam, link] = [teamAt(teamId, before), linkOf(after, sourceId)];
  const show = (bot: Bot) => ({
    ...{ id: bot.id, name: bot.name, picture: bot.picture },
  });
  const touched = (from: string) =>
    stable(oldTeam.bots.find((b) => b.id === from)) !==
    stable(team.bots.find((b) => b.id === from));
  const nameOf = (from: string) =>
    [...team.bots, ...oldTeam.bots].find((b) => b.id === from)?.name ?? "";
  const work = workDifferences(
    renamed(was, (id) => is.bots.find((b) => b.id === id)?.name),
    is,
    stays,
  );
  // A bot that goes away also leaves a workflow that is the project's own.
  const workflow =
    work.length || sameWork(was, is) ? work : [{ what: "Workflow" }];
  const ruleIn = ({ rules }: Team, id: string) =>
    stable(rules.find((r) => r.botId === id));
  const rules = [...new Set([...was.rules, ...is.rules].map((r) => r.botId))];
  const leads = ({ workflows }: Places) =>
    mergingOf(workflows?.merging, sourceId).by === "lead" ||
    answererOf(workflows?.answering, sourceId) === "lead";
  const links = link?.bots ?? [];
  // Of the bots that My team has no more.
  const gone = (linkOf(before, sourceId)?.bots ?? []).filter(
    (l) => !links.some((now) => now.from === l.from),
  );
  const keepsWork =
    linkOf(before, sourceId)?.ownWorkflow &&
    link?.ownWorkflow &&
    !workflow.length &&
    !sameWork(oldTeam, team);
  return {
    sourceId,
    bots: [
      ...is.bots.flatMap((bot): TeamEffect["bots"] => {
        const old = was.bots.find((b) => b.id === bot.id);
        if (!old) return [{ ...show(bot), how: "added", what: [] }];
        const what = botDifferences(old, bot, stays);
        return what.length ? [{ ...show(bot), how: "changed", what }] : [];
      }),
      ...was.bots
        .filter((bot) => !is.bots.some((b) => b.id === bot.id))
        .map((bot) => ({ ...show(bot), how: "removed" as const, what: [] })),
    ],
    workflow,
    keeps: [
      ...[...links, ...gone].flatMap(({ as, from }) =>
        as && touched(from) ? [{ name: nameOf(from), as }] : [],
      ),
      ...(keepsWork ? [{ name: "Workflow", as: "own" as const }] : []),
    ],
    held: links.flatMap(({ from, held, id }) =>
      held ? [{ id, name: nameOf(from), why: held }] : [],
    ),
    merges:
      !!is.workflow.final &&
      !(was.workflow.final && was.workflow.on) &&
      is.workflow.on &&
      mergingOf(after.workflows?.merging, sourceId).by === "lead"
        ? true
        : undefined,
    answers:
      (answersItself(sourceId, after) && !answersItself(sourceId, before)) ||
      undefined,
    resets: (leads(before) && !leads(after)) || undefined,
    rules: rules.filter((id) => ruleIn(was, id) !== ruleIn(is, id)),
  };
}

export const isAffected = ({ bots, workflow }: TeamEffect) =>
  bots.length > 0 || workflow.length > 0;

// Changes with every place that a request reads, and with the setups that cannot be used.
function seenOf(before: Places, after: Places, sources: string[]) {
  const all = [teamId, ...[...new Set(sources)].sort()];
  return fingerprint([
    all.map((id) => [
      teamAt(id, before),
      linkOf(before, id) ?? null,
      mergingOf(before.workflows?.merging, id).by,
      // The form can be older than the project, and then it knows no first choice.
      choiceOf(withoutFirst(before, id).workflows?.answering, id) ?? null,
      approverOf(id, before).by,
    ]),
    // The words of a reason can change.
    all.flatMap((id) =>
      (linkOf(after, id)?.bots ?? []).flatMap((l) =>
        l.held ? [[id, l.from]] : [],
      ),
    ),
  ]);
}

// The project whose bots become My team does not change, so it follows only in what is the
// same. The bots that it did not give stay its own.
function withSource(places: Places, request: CopyRequest): Places {
  const link = linkOf(places, request.from);
  if (!link) return places;
  const { bots, from: sourceId } = request;
  const team = copyOf(request, places);
  const project = teamAt(sourceId, places);
  const work = placed(
    team,
    sourceId,
    (id) => bots.find((b) => b.id === id)?.from,
  );
  return withLink(places, {
    ...link,
    bots: bots.map(({ from: id, id: from, instructions, name, settings }) => {
      const { as, more } = link.bots.find((l) => l.id === id) ?? {};
      const own = project.bots.find((b) => b.id === id);
      const gives = [name, settings, joined(instructions, as ? "" : more)];
      const same =
        !as &&
        stable(gives) === stable([own?.name, own?.settings, own?.instructions]);
      return { ...{ from, id, more }, as: same ? undefined : "own" };
    }),
    ownWorkflow:
      link.ownWorkflow || !sameWork(work, project) ? true : undefined,
  });
}

function changeAll(
  { edit, more }: Extract<TeamRequest, { type: "all" }>,
  before: Places,
  facts: Facts,
): Places {
  const sourceId = placeOfEdit(edit, before);
  // The same request already deleted this bot.
  if (!sourceId) return before;
  let next = before;
  let theirs = edit;
  if (sourceId !== teamId) {
    const link = linkOf(before, sourceId);
    if (!link) throw new Stop(changedMeanwhile);
    theirs = toTeam(edit, link, before);
    if (
      more !== undefined &&
      edit.on === "bots" &&
      edit.request.type === "save"
    )
      next = withLink(next, withMore(link, edit.request.bots[0].id, more));
  }
  const problem = editProblem(theirs, next);
  if (problem) throw new Stop(problem);
  const team = teamAt(teamId, before);
  if (theirs.on === "copy") next = withSource(next, theirs.request);
  next = settled(withEdit(next, theirs), teamId);
  for (const link of followersOf(next, facts))
    next = sync(next, link, team, facts);
  return next;
}

function change(request: TeamRequest, before: Places, facts: Facts): Places {
  const team = teamAt(teamId, before);
  const mine = (sourceId: string) => {
    const link = linkOf(before, sourceId);
    if (!link) throw new Stop(changedMeanwhile);
    return link;
  };
  switch (request.type) {
    case "all":
      return changeAll(request, before, facts);
    case "here":
      return changeHere(request, before, facts);
    case "follow":
      return request.projects.reduce(
        (places, start) => begin(start, places, facts),
        before,
      );
    case "update":
      return followersOf(before, facts).reduce(
        (places, link) => sync(places, link, team, facts),
        before,
      );
    case "stop":
      return {
        ...before,
        follows: before.follows?.filter((f) => f.sourceId !== request.sourceId),
      };
    case "more": {
      const { bot: from, more, sourceId } = request;
      const link = mine(sourceId);
      const known = link.bots.find((l) => l.from === from);
      const theirs = team.bots.find((b) => b.id === from);
      const own = botsOf(before.bots, sourceId).find((b) => b.id === known?.id);
      if (!known || known.as || !theirs || !own)
        throw new Stop(changedMeanwhile);
      const instructions = joined(theirs.instructions, more);
      const excess = instructions.length - instructionLimit.project;
      if (excess > 0)
        throw new Stop(
          `The instructions are ${excess} characters too long together with those of ${teamName}. Shorten them.`,
        );
      const next = withBot(withLink(before, withMore(link, known.id, more)), {
        ...own,
        instructions,
      });
      check(next, sourceId, facts);
      return next;
    }
    case "set": {
      const { as, bot: from, sourceId } = request;
      const link = mine(sourceId);
      if (!from) {
        if (as === "left") throw new Stop(changedMeanwhile);
        const next = {
          ...link,
          ownWorkflow: as === "own" ? (true as const) : undefined,
        };
        const places = withLink(before, next);
        return as === "own" ? places : sync(places, next, team, facts, []);
      }
      const known = link.bots.find((l) => l.from === from);
      const own = botsOf(before.bots, sourceId).find((b) => b.id === known?.id);
      if (!known || (as === "own" && !own)) throw new Stop(changedMeanwhile);
      const next = linkedAs(link, known.id, as === "team" ? undefined : as);
      const places = withLink(before, next);
      if (as === "team") return sync(places, next, team, facts, [from]);
      return as === "own" || !own
        ? places
        : settled(withBot(places, deletedBot(own)), sourceId);
    }
  }
}

// Which projects a request is about.
function sourcesOf(request: TeamRequest, before: Places, facts: Facts) {
  switch (request.type) {
    case "all": {
      const place = placeOfEdit(request.edit, before);
      return [
        ...followersOf(before, facts).map((f) => f.sourceId),
        ...(place && place !== teamId ? [place] : []),
        ...(request.edit.on === "copy" ? [request.edit.request.from] : []),
      ];
    }
    case "here": {
      const place = placeOfEdit(request.edit, before);
      return place ? [place] : [];
    }
    case "follow":
      return request.projects.map((p) => p.sourceId);
    case "update":
      return followersOf(before, facts).map((f) => f.sourceId);
    default:
      return [request.sourceId];
  }
}

// What a request does to every place, or why it does nothing.
export function outcomeOf(
  request: TeamRequest,
  before: Places,
  facts: Facts,
): Outcome | NotPossible {
  try {
    const sources = [...new Set(sourcesOf(request, before, facts))];
    if (sources.some((id) => !facts.isHere(id)))
      throw new Stop("Add this project to Ducky first.", 403);
    const after = change(request, before, facts);
    const followers = sources.filter((id) => linkOf(after, id));
    const projects = followers.map((id) => effectOf(id, before, after, facts));
    const asking =
      ["all", "follow", "update"].includes(request.type) ||
      (request.type === "set" && request.as === "team");
    return {
      after,
      projects,
      asks:
        asking &&
        projects.some(
          (p) =>
            isAffected(p) ||
            p.keeps.length > 0 ||
            !linkOf(before, p.sourceId) ||
            stable(linkOf(before, p.sourceId)) !==
              stable(linkOf(after, p.sourceId)),
        ),
      seen: seenOf(before, after, sources),
    };
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    return { problem: error.message, status: error.status };
  }
}

// What the form shows first for a project: each bot of My team takes the place of one of
// its kind, and nothing is kept.
export function firstStart(sourceId: string, places: Places): FollowStart {
  const { bots } = teamAt(teamId, places);
  const found = pairs(bots, botsOf(places.bots, sourceId));
  return {
    sourceId,
    bots: bots.map(({ id }) => ({ from: id, id: found.get(id) })),
  };
}

// What a project that follows does not take from My team, or misses.
export function standing(sourceId: string, places: Places, facts: Facts) {
  const link = linkOf(places, sourceId);
  if (!link) return;
  const stays = staysIn(facts, sourceId);
  const team = teamAt(teamId, places);
  const project = teamAt(sourceId, places);
  const own = project.bots.filter(
    (bot) => !link.bots.some((l) => l.id === bot.id),
  );
  const missed = outcomeOf({ type: "update" }, places, {
    ...facts,
    isHere: (id) => id === sourceId,
  });
  const nameHere = (from: string) => {
    const known = link.bots.find((l) => l.from === from);
    return project.bots.find((b) => b.id === known?.id)?.name;
  };
  return {
    link,
    // The bots that only this project has.
    alone: own,
    bots: team.bots.map((theirs) => {
      const known = link.bots.find((l) => l.from === theirs.id);
      const bot = project.bots.find((b) => b.id === known?.id);
      return {
        theirs,
        link: known,
        bot,
        differences: bot && known?.as ? botDifferences(theirs, bot, stays) : [],
      };
    }),
    workflow: link.ownWorkflow
      ? workDifferences(renamed(team, nameHere), project, stays)
      : [],
    // What the next update changes. An older release does not know who follows.
    behind:
      "problem" in missed || !missed.projects.some(isAffected)
        ? undefined
        : missed.projects[0],
    // Why no change of My team can arrive.
    stuck: "problem" in missed ? missed.problem : undefined,
  };
}

// The links after an older release, which can give My team new bots in the place of the old
// ones. Each new one is the bot of the project with its name.
export const relinked = (follows: Following[], bots: Bot[]): Following[] =>
  follows.map((link) => {
    const team = botsOf(bots, teamId);
    const free = team.filter((b) => !link.bots.some((l) => l.from === b.id));
    return {
      ...link,
      bots: link.bots.map((l) => {
        if (team.some((b) => b.id === l.from)) return l;
        const own = bots.find((b) => b.id === l.id);
        const next =
          own &&
          free.find(
            (b) =>
              b.name.trim().toLowerCase() === own.name.trim().toLowerCase(),
          );
        return next ? { ...l, from: next.id } : l;
      }),
    };
  });
