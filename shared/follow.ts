// How the projects follow their teams. Their bots and their workflow stay in the usual
// tables, so nothing that starts an agent knows about this. A change of a team computes them
// all again, and never those of another team. The page, the server and the demo share this
// computation: what the page shows before the click is what the server then saves.
import { botsOf, deletedBot } from "./bots.ts";
import {
  editProblem,
  placeOfEdit,
  withEdit,
  type ReviewersEdit,
  type WorkEdit,
} from "./edits.ts";
import { answererOf, choiceOf, letsChief, withFirst } from "./blocked.ts";
import { mergingOf } from "./final.ts";
import {
  botDifferences,
  renamed,
  sameWork,
  staysIn,
  workDifferences,
} from "./follow-differences.ts";
import { begin } from "./follow-start.ts";
import { create, remove, rename } from "./follow-teams.ts";
import {
  changedMeanwhile,
  check,
  checkFormat,
  followersOf,
  followsSkill,
  joined,
  linkOf,
  longestOf,
  settled,
  Stop,
  sync,
  withBot,
  withLink,
  type Facts,
  type NotPossible,
} from "./follow-sync.ts";
import { harnessName, harnessOf, sameHarness, withHarness } from "./harness.ts";
import { fitsKind, type Bot } from "./schema/bots.ts";
import {
  isTeamId,
  type CopyRequest,
  type Following,
  type TeamEdit,
  type TeamEffect,
  type TeamLink,
  type TeamRequest,
} from "./schema/team.ts";
import { author, type Workflow } from "./schema/workflows.ts";
import {
  copyOf,
  fingerprint,
  placed,
  stable,
  teamAt,
  teamNameOf,
  type Places,
  type Team,
} from "./team.ts";
import { answererNow, approverOf } from "./workflows-deciders.ts";

export type Outcome = {
  after: Places;
  projects: TeamEffect[];
  // Whether the owner must see this before it is saved.
  asks: boolean;
  // Changes with everything that the owner saw before the click.
  seen: string;
};

// How an edit is saved. "plain" is the request of its form, as without a team. "here"
// changes only the project, and there is nothing to ask. "ask" is for the owner to decide,
// or to confirm.
export function wayOf(
  edit: TeamEdit,
  places: Places,
  facts: Pick<Facts, "isHere">,
): "plain" | "here" | "ask" {
  const sourceId = placeOfEdit(edit, places);
  if (!sourceId) return "plain";
  if (isTeamId(sourceId))
    return followersOf(places, sourceId, facts).length ? "ask" : "plain";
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

// The same change in the team, when the owner wants the one of a project everywhere. Only
// what differs from the project goes there, because a project can miss a bot or keep an
// older setup.
function toTeam(edit: TeamEdit, link: Following, places: Places): TeamEdit {
  const { team: to } = link;
  const alone = `This bot is only in this project, so ${teamNameOf(places, to)} cannot have this change. Choose “Only here”.`;
  const back = (id: string) => {
    const known = link.bots.find((l) => l.id === id && l.as !== "left");
    if (!known) throw new Stop(alone);
    return known.from;
  };
  const team = teamAt(to, places);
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
        ...["comments", "createsIssues", "format", "job"],
      ] as (keyof typeof next)[])
        if (stable(next[key]) !== stable(now[key]))
          Object.assign(result, { [key]: next[key] });
      const saved = { ...result, instructions };
      if (!fitsKind(saved)) throw new Stop(changedMeanwhile);
      return saved;
    });
    return { on: "bots", request: { type: "save", bots } };
  }
  if (edit.on === "reviewers") {
    const request = edit.request as ReviewersEdit;
    return { on: "reviewers", request: { ...request, sourceId: to } };
  }
  if (edit.on === "copy") return edit;
  const request = edit.request as WorkEdit;
  if (request.type === "place")
    return { on: "workflow", request: { ...request, sourceId: to } };
  if (request.type === "rule")
    return {
      on: "workflow",
      request: { ...request, sourceId: to, botId: back(request.botId) },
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
      checkFormat(bot, sourceId, facts, places);
      link = linkedAs(link, bot.id, "own");
      if (more !== undefined) link = withMore(link, bot.id, more);
    }
  return settled(withLink(withEdit(places, edit), link), sourceId);
}

function effectOf(
  sourceId: string,
  before: Places,
  after: Places,
  facts: Facts,
): TeamEffect {
  const stays = staysIn(facts, sourceId);
  const [was, is] = [teamAt(sourceId, before), teamAt(sourceId, after)];
  // Only a project that follows after the request has an effect.
  const [old, link] = [linkOf(before, sourceId), linkOf(after, sourceId)!];
  // In a change of team, this is the new one, and nothing changed in it.
  const [oldTeam, team] = [before, after].map((p) => teamAt(link.team, p));
  const show = (bot: Bot) => ({
    ...{ id: bot.id, name: bot.name, picture: bot.picture },
  });
  const touched = (from: string) =>
    stable(oldTeam.bots.find((b) => b.id === from)) !==
    stable(team.bots.find((b) => b.id === from));
  // Another team can bring another one.
  const [oldHarness, harness] = [before, after].map((p) =>
    harnessOf(sourceId, p),
  );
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
  const harnesses = sameHarness(oldHarness, harness)
    ? []
    : [
        {
          what: "Harness",
          ...{ before: harnessName(oldHarness), after: harnessName(harness) },
        },
      ];
  const ruleIn = ({ rules }: Team, id: string) =>
    stable(rules.find((r) => r.botId === id));
  const rules = [...new Set([...was.rules, ...is.rules].map((r) => r.botId))];
  const merger = ({ workflows }: Places) =>
    mergingOf(workflows?.merging, sourceId).by;
  const answerer = ({ follows, workflows }: Places) =>
    answererOf({ answering: workflows?.answering, follows }, sourceId);
  const leads = (places: Places) =>
    merger(places) === "lead" || letsChief(answerer(places));
  const toYou = (who: typeof answerer) =>
    letsChief(who(before)) && who(after) === "you";
  const [oldAnswers, answers] = [before, after].map((places) =>
    answererNow(sourceId, places),
  );
  // Without a bot, nobody chose the Chief of Staff for what comes now.
  const hadBots = was.bots.length > 0;
  const links = link.bots;
  // Of the bots that its team has no more.
  const gone = (old?.team === link.team ? old.bots : []).filter(
    (l) => !links.some((now) => now.from === l.from),
  );
  const keepsWork =
    old?.ownWorkflow &&
    link.ownWorkflow &&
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
    workflow: [...workflow, ...harnesses],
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
      merger(after) === "lead"
        ? true
        : undefined,
    answers:
      answers === "lead" && oldAnswers !== "lead"
        ? true
        : answers === "later" && oldAnswers === "you"
          ? "later"
          : undefined,
    mergesYou: (hadBots && toYou(merger)) || undefined,
    answersYou: (hadBots && toYou(answerer)) || undefined,
    resets: (!hadBots && leads(before) && !leads(after)) || undefined,
    rules: rules.filter((id) => ruleIn(was, id) !== ruleIn(is, id)),
  };
}

export const isAffected = ({ bots, workflow }: TeamEffect) =>
  bots.length > 0 || workflow.length > 0;

// Changes with every place that a request reads, and with the setups that cannot be used.
function seenOf(
  before: Places,
  after: Places,
  teams: string[],
  sources: string[],
) {
  const all = [teams, sources].flatMap((ids) => [...new Set(ids)].sort());
  return fingerprint([
    all.map((id) => [
      teamAt(id, before),
      linkOf(before, id) ?? null,
      mergingOf(before.workflows?.merging, id).by,
      // The form can be older than the project, and then it knows no first choice.
      choiceOf(before.workflows?.answering, id) ?? null,
      approverOf(id, before).by,
      harnessOf(id, before),
    ]),
    // The words of a reason can change.
    all.flatMap((id) =>
      (linkOf(after, id)?.bots ?? []).flatMap((l) =>
        l.held ? [[id, l.from]] : [],
      ),
    ),
  ]);
}

// The project whose bots become its team does not change, so it follows only in what is the
// same. The bots that it did not give stay its own. One that does not follow this team has
// nothing to change.
function withSource(places: Places, request: CopyRequest): Places {
  const link = linkOf(places, request.from);
  if (link?.team !== request.to) return places;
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

// Whether another device deleted this team. A list of teams is not always there.
const isGone = ({ teams }: Places, id: string) =>
  !!teams && !teams.some((t) => t.id === id);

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
  let to: string = sourceId;
  if (!isTeamId(sourceId)) {
    const link = linkOf(before, sourceId);
    if (!link) throw new Stop(changedMeanwhile);
    to = link.team;
    theirs = toTeam(edit, link, before);
    if (
      more !== undefined &&
      edit.on === "bots" &&
      edit.request.type === "save"
    )
      next = withLink(next, withMore(link, edit.request.bots[0].id, more));
  }
  if (isGone(before, to)) throw new Stop(changedMeanwhile);
  const problem = editProblem(theirs, next);
  if (problem) throw new Stop(problem);
  const team = teamAt(to, before);
  if (theirs.on === "copy") next = withSource(next, theirs.request);
  next = settled(withEdit(next, theirs), to);
  for (const link of followersOf(next, to, facts))
    next = sync(next, link, team, facts);
  return next;
}

function change(request: TeamRequest, before: Places, facts: Facts): Places {
  const mine = (sourceId: string) => {
    const link = linkOf(before, sourceId);
    if (!link) throw new Stop(changedMeanwhile);
    return link;
  };
  switch (request.type) {
    case "create":
      return create(request, before);
    case "rename":
      return rename(request, before);
    case "remove":
      return remove(request, before, facts);
    case "all":
      return changeAll(request, before, facts);
    case "here":
      return changeHere(request, before, facts);
    case "follow":
      return request.projects.reduce(
        (places, start) => begin(start, request.team, places, facts),
        before,
      );
    case "update": {
      const team = teamAt(request.team, before);
      return followersOf(before, request.team, facts).reduce(
        (places, link) => sync(places, link, team, facts),
        before,
      );
    }
    // Without a team, nobody but the owner answers there until they choose it.
    case "stop":
      return withFirst(
        {
          ...before,
          follows: before.follows?.filter(
            (f) => f.sourceId !== request.sourceId,
          ),
          // What its bots start with stays the same.
          harnesses: withHarness(
            before.harnesses,
            request.sourceId,
            harnessOf(request.sourceId, before),
          ),
        },
        request.sourceId,
      );
    case "more": {
      const { bot: from, more, sourceId } = request;
      const link = mine(sourceId);
      const known = link.bots.find((l) => l.from === from);
      const theirs = botsOf(before.bots, link.team).find((b) => b.id === from);
      const own = botsOf(before.bots, sourceId).find((b) => b.id === known?.id);
      if (!known || known.as || !theirs || !own)
        throw new Stop(changedMeanwhile);
      const instructions = joined(theirs.instructions, more);
      if (theirs.job?.skill && more.trim())
        throw new Stop(followsSkill(theirs));
      const excess = instructions.length - longestOf(theirs);
      if (excess > 0)
        throw new Stop(
          `The instructions are ${excess} characters too long together with those of ${teamNameOf(before, link.team)}. Shorten them.`,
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
      const team = teamAt(link.team, before);
      if (!from) {
        if (as === "left") throw new Stop(changedMeanwhile);
        const next = {
          ...link,
          ownWorkflow: as === "own" ? (true as const) : undefined,
        };
        const places = withLink(before, next);
        return as === "own"
          ? places
          : sync(places, next, team, facts, { some: [] });
      }
      const known = link.bots.find((l) => l.from === from);
      const own = botsOf(before.bots, sourceId).find((b) => b.id === known?.id);
      if (!known || (as === "own" && !own)) throw new Stop(changedMeanwhile);
      const next = linkedAs(link, known.id, as === "team" ? undefined : as);
      const places = withLink(before, next);
      if (as === "team")
        return sync(places, next, team, facts, { some: [from] });
      return as === "own" || !own
        ? places
        : settled(withBot(places, deletedBot(own)), sourceId);
    }
  }
}

// Which teams a request reads: its own, and those that the projects had.
function teamsOf(request: TeamRequest, before: Places): string[] {
  const has = (sourceId = "") => {
    const link = linkOf(before, sourceId);
    return link ? [link.team] : [];
  };
  switch (request.type) {
    case "create":
      return [request.team.id];
    case "rename":
    case "remove":
    case "update":
      return [request.team];
    case "follow":
      return [
        request.team,
        ...request.projects.flatMap((p) => has(p.sourceId)),
      ];
    case "all":
    case "here": {
      const place = placeOfEdit(request.edit, before);
      return place && isTeamId(place) ? [place] : has(place);
    }
    default:
      return has(request.sourceId);
  }
}

// Which projects a request is about.
function sourcesOf(request: TeamRequest, before: Places, facts: Facts) {
  const following = (team?: string) =>
    team ? followersOf(before, team, facts).map((f) => f.sourceId) : [];
  switch (request.type) {
    case "create":
      return request.copy ? [request.copy.from] : [];
    case "rename":
    case "remove":
      return [];
    case "all": {
      const place = placeOfEdit(request.edit, before);
      return [
        ...following(teamsOf(request, before)[0]),
        ...(place && !isTeamId(place) ? [place] : []),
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
      return following(request.team);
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
    // A copy can come from another team.
    if (sources.some((id) => !isTeamId(id) && !facts.isHere(id)))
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
      seen: seenOf(before, after, teamsOf(request, before), sources),
    };
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    return { problem: error.message, status: error.status };
  }
}

// What a project that follows does not take from its team, or misses.
export function standing(sourceId: string, places: Places, facts: Facts) {
  const link = linkOf(places, sourceId);
  if (!link) return;
  const stays = staysIn(facts, sourceId);
  const team = teamAt(link.team, places);
  const project = teamAt(sourceId, places);
  const own = project.bots.filter(
    (bot) => !link.bots.some((l) => l.id === bot.id),
  );
  const missed = outcomeOf({ type: "update", team: link.team }, places, {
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
    // Why no change of its team can arrive.
    stuck: "problem" in missed ? missed.problem : undefined,
  };
}

// The links after an older release, which can give the first team new bots in the place of the old
// ones. Each new one is the bot of the project with its name.
export const relinked = (follows: Following[], bots: Bot[]): Following[] =>
  follows.map((link) => {
    const team = botsOf(bots, link.team);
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
