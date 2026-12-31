// What differs between two bots or two workflows, in words for the owner.
import { codeName } from "../services/index.ts";
import { conditionOf } from "./rules.ts";
import { placeDifferences } from "./local.ts";
import { reviewersName } from "./limits.ts";
import { type Facts } from "./follow-sync.ts";
import { type Bot } from "./schema/bots.ts";
import { kindOf } from "./schema/kinds.ts";
import { type OwnJob, type OwnPlace } from "./schema/own-job.ts";
import { profileOf } from "./schema/profiles.ts";
import { type Difference } from "./schema/team.ts";
import { orchestratorNames } from "./schema/tools.ts";
import { author, type TriggerId, type Worker } from "./schema/workflows.ts";
import { hasCode } from "./tasks.ts";
import { conditionsOf, stable, type Team } from "./team.ts";
import { toolName } from "./tool-names.ts";
import { titleAt, triggersFor, workersAt } from "./workflows-bots.ts";
import { authorName } from "./workflows-words.ts";

const yes = (value?: boolean) => (value ? "Yes" : "No");

const only = (what: string, a?: string, b?: string): Difference[] =>
  a === b ? [] : [{ what, before: a, after: b }];

// Without the two texts, because they are long.
const text = (what: string, a = "", b = ""): Difference[] =>
  a === b ? [] : [{ what }];

const placeNames: Record<OwnPlace, string> = {
  ...{ task: "A task", pull: "A pull request", project: "The whole project" },
};

function jobDifferences(a?: OwnJob, b?: OwnJob) {
  const place = (job?: OwnJob) => job && placeNames[job.on];
  const rights = (job?: OwnJob) =>
    job && (job.writes ? "Changes code" : "Only reads");
  const most = (job?: OwnJob) => job && String(job.perDay);
  return [
    ...only("Skill", a?.skill, b?.skill),
    ...text("When it starts", a?.when, b?.when),
    ...only("Works on", place(a), place(b)),
    ...only("Rights", rights(a), rights(b)),
    ...only("Asks you first", yes(a?.asks), yes(b?.asks)),
    ...only("Most starts in a day", most(a), most(b)),
  ];
}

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
    ...jobDifferences(a.job, b.job),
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
export const renamed = (
  team: Team,
  nameOf: (id: string) => string | undefined,
) => ({
  ...team,
  bots: team.bots.map((bot) => ({ ...bot, name: nameOf(bot.id) ?? bot.name })),
});

// Whether a workflow is the same in every part, also in one that no sentence names.
export function sameWork(a: Omit<Team, "bots">, b: Omit<Team, "bots">) {
  const textOf = ({ place, reviewers, rules, workflow }: Omit<Team, "bots">) =>
    // The order of the rules means nothing, and a new one goes to the end.
    stable([place, reviewers, rules.map(stable).sort(), workflow]);
  return textOf(a) === textOf(b);
}
