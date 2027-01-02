// What a change of a bot, a workflow or a team does, before it is saved. The rules are those of
// the page, in `shared/follow.ts`.
import { editProblem, withEdit } from "../../shared/edits.ts";
import { outcomeOf, wayOf } from "../../shared/follow.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import {
  isTeamId,
  teamRequest,
  type Difference,
  type TeamEdit,
  type TeamEffect,
  type TeamRequest,
} from "../../shared/schema/team.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { groupsOf, keptBy } from "../../shared/state/effects.ts";
import { asSaved } from "../../shared/bots.ts";
import { stable, teamAt, teamNameOf, type Places } from "../../shared/team.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { checkSetups, factsOf, placesOf } from "../team.ts";
import { type At } from "./setting.ts";

export type Where = "here" | "team";

// The same computation as `changeTeam`, without the save. Nothing waits after it, so the
// caller reads the rest at the same moment.
export async function outcomeNow(
  ducky: Context,
  requestOf: (places: Places) => TeamRequest,
) {
  const setups = checkSetups(ducky);
  const lessons = ducky.lessonEngine.team.saving();
  for (;;) {
    const before = placesOf(ducky);
    const request = requestOf(before);
    const outcome = outcomeOf(request, before, {
      ...factsOf(ducky),
      unusable: setups.unusable,
    });
    const refused =
      "problem" in outcome ? undefined : lessons.problem(before, outcome.after);
    if (setups.isMissing()) await setups.learn();
    else if (lessons.isMissing()) await lessons.learn();
    else {
      if ("problem" in outcome)
        throw new Refusal(outcome.status, outcome.problem);
      if (refused) throw new Refusal(409, refused);
      return { ...outcome, before, request };
    }
  }
}

// With what the owner saw, so that the route saves nothing else.
export const asSeen = (request: TeamRequest, seen: string): TeamRequest =>
  ["all", "follow", "set", "update"].includes(request.type)
    ? teamRequest.parse({ ...request, seen })
    : teamRequest.parse(request);

export const differenceText = ({ after, before, what }: Difference) =>
  before === undefined && after === undefined
    ? what
    : `${what}: ${before ?? "none"} → ${after ?? "none"}`;

// What the projects get, in the sentences of the page.
export function effectsIn(projects: TeamEffect[], data: Snapshot) {
  const all = groupsOf(projects, data).flatMap(({ changes, names }) =>
    changes.map(({ text, warns, what = [] }) => ({
      warns,
      text: [
        `${names.join(", ")}: ${text}`,
        ...(what.length ? [what.map(differenceText).join("; ") + "."] : []),
      ].join(" "),
    })),
  );
  return {
    lines: [
      ...all.filter((one) => !one.warns).map((one) => one.text),
      ...keptBy(projects, data),
    ],
    warnings: all.filter((one) => one.warns).map((one) => one.text),
  };
}

// The address of the form that saves an edit, for a place that no team has to do with.
const pathOf = ({ on }: TeamEdit) =>
  on === "bots"
    ? "/api/bots"
    : on === "reviewers"
      ? "/api/limits"
      : "/api/workflows";

export const editPaths = [
  ...["/api/bots", "/api/workflows", "/api/limits", "/api/team"],
];

export const teamOf = (places: Places, sourceId: string) => {
  const team = linkOf(places, sourceId)?.team;
  return team && { id: team, name: teamNameOf(places, team) };
};

// Where the owner wants the change. With "team", it is made in the team itself.
export function placeOfWhere(
  places: Places,
  sourceId: string,
  where: Where | undefined,
) {
  if (!where) return sourceId;
  if (isTeamId(sourceId))
    throw new Refusal(
      409,
      "--where is for a project that follows a team. This already changes the team.",
    );
  const team = teamOf(places, sourceId);
  if (!team)
    throw new Refusal(
      409,
      "This project follows no team, so leave out --where.",
    );
  return where === "team" ? team.id : sourceId;
}

// What an edit sends, and every place before and after it. It is computed after the last wait.
export async function plannedEdit(
  ducky: Context,
  {
    data,
    editOf,
    sourceId,
    where,
  }: {
    data: Snapshot;
    sourceId: string;
    where?: Where;
    editOf(places: At["places"]): TeamEdit;
  },
) {
  const inTeam = isTeamId(sourceId);
  const places = placesOf(ducky);
  const edit = editOf(places);
  const way = wayOf(edit, places, factsOf(ducky));
  const team = teamOf(places, sourceId);
  // The project goes on with its team, so the owner knows what this leaves.
  const follows =
    team && `This project follows ${team.name}, so this needs your yes.`;
  if (way === "plain" && edit.on !== "copy") {
    const problem = editProblem(edit, places);
    if (problem) throw new Refusal(409, problem);
    return {
      ...{ path: pathOf(edit), request: edit.request, lines: [] },
      ...{ before: places, after: withEdit(places, edit) as At["places"] },
      warnings: follows ? [follows] : [],
      asks: !!follows,
    };
  }
  const isRename = edit.on === "bots" && edit.request.type === "rename";
  if (!inTeam && way === "ask") {
    if (isRename)
      throw new Refusal(
        409,
        `This project has the names of its bots from ${team!.name}. Add --where team to rename it there, or change only this project with ducky bot change <bot> name <name> --where here.`,
      );
    if (where !== "here")
      throw new Refusal(
        409,
        `This project follows ${team!.name}. Add --where here to change only this project, or --where team to change ${team!.name} and all the projects that follow it.`,
      );
  }
  const found = await outcomeNow(ducky, (now) => ({
    type: inTeam ? "all" : "here",
    edit: editOf(now as At["places"]),
  }));
  const shown = effectsIn(found.projects, data);
  return {
    ...{ path: "/api/team", request: asSeen(found.request, found.seen) },
    before: found.before as At["places"],
    after: found.after as At["places"],
    lines: inTeam
      ? shown.lines.length
        ? shown.lines
        : ["No project changes."]
      : [
          edit.on === "bots" && edit.request.type === "delete"
            ? "The other projects keep this bot, and this one goes without it."
            : `The ${edit.on === "bots" ? "bot" : "workflow"} is then this project's own. A change of ${team?.name} does not change it any more.`,
        ],
    warnings: shown.warnings,
    asks: true,
  };
}

// A place as the owner sees it, to compare what was with what is. The new bots of a project
// have other IDs each time, so the names stand for them.
export function placeMark(places: Places, sourceId: string) {
  const link = linkOf(places, sourceId);
  const { bots, ...work } = teamAt(sourceId, places);
  const named = bots.reduce(
    (text, { id, name }) =>
      text.replaceAll(id, JSON.stringify("bot " + name).slice(1, -1)),
    JSON.stringify({
      ...work,
      bots: bots.map(asSaved),
    }),
  );
  const { bots: all, rules, ...rest } = JSON.parse(named);
  const sorted = (list: unknown[]) => list.map(stable).sort();
  return {
    ...{ ...rest, bots: sorted(all), rules: sorted(rules) },
    link: link && {
      ...{ team: link.team, ownWorkflow: link.ownWorkflow ?? null },
      bots: sorted(link.bots.map(({ as, from, more }) => ({ as, from, more }))),
    },
  };
}
