// The teams themselves: a new one, another name, and the end of one.
import { choiceOf } from "./blocked.ts";
import { plain } from "./bots.ts";
import { editProblem, withEdit } from "./edits.ts";
import {
  changedMeanwhile,
  followersOf,
  settled,
  Stop,
  type Facts,
} from "./follow-sync.ts";
import {
  isTeamId,
  teamId,
  type NamedTeam,
  type TeamEdit,
  type TeamRequest,
} from "./schema/team.ts";
import { type Places } from "./team.ts";

type Request<Type> = Extract<TeamRequest, { type: Type }>;

function checkName(
  teams: NamedTeam[],
  { id, name }: Pick<NamedTeam, "id" | "name">,
) {
  const other = teams.find((t) => t.id !== id && plain(t.name) === plain(name));
  if (other)
    throw new Stop(
      `Another team is called ${other.name}. Choose another name.`,
    );
}

export function create(
  { copy, team }: Request<"create">,
  places: Places,
): Places {
  const { teams = [], workflows } = places;
  const known = teams.find((t) => t.id === team.id);
  if (known) {
    // The same request again, also when its answer was lost.
    if (known.name === team.name) return places;
    throw new Stop(changedMeanwhile);
  }
  checkName(teams, team);
  const next = { ...places, teams: [...teams, team] };
  if (!copy) return next;
  const edit: TeamEdit = { on: "copy", request: copy };
  const problem = editProblem(edit, next);
  if (problem) throw new Stop(problem);
  const copied = settled(withEdit(next, edit), team.id);
  // Who answers in a project is only about that project.
  const by = isTeamId(copy.from)
    ? choiceOf(workflows?.answering, copy.from)
    : undefined;
  if (!by) return copied;
  const work = copied.workflows!;
  const answering = [...(work.answering ?? []), { sourceId: team.id, by }];
  return { ...copied, workflows: { ...work, answering } };
}

export function rename(
  { name, team: id }: Request<"rename">,
  places: Places,
): Places {
  const { teams = [] } = places;
  if (!teams.some((t) => t.id === id)) throw new Stop(changedMeanwhile);
  checkName(teams, { id, name });
  return {
    ...places,
    teams: teams.map((t) => (t.id === id ? { ...t, name } : t)),
  };
}

export function remove(
  { team: id }: Request<"remove">,
  places: Places,
  facts: Pick<Facts, "isHere" | "nameOf">,
): Places {
  const { bots, follows, harnesses, limits, teams = [], workflows } = places;
  const team = teams.find((t) => t.id === id);
  if (!team) return places;
  const here = followersOf(places, id, facts).map((f) =>
    facts.nameOf(f.sourceId),
  );
  if (here.length)
    throw new Stop(
      `${new Intl.ListFormat("en").format(here)} ${here.length > 1 ? "follow" : "follows"} ${team.name}. Choose another team there, or stop following, then delete it.`,
    );
  const others = <T extends { sourceId: string }>(list?: T[]) =>
    list?.filter((one) => one.sourceId !== id);
  return {
    teams: teams.filter((t) => t !== team),
    bots: others(bots),
    // Only of projects that are not in Ducky any more.
    follows: follows?.filter((f) => f.team !== id),
    // The one of the first team also counts for the projects without a team.
    harnesses: harnesses?.filter((h) => h.place !== id || id === teamId),
    limits: limits && { ...limits, projects: others(limits.projects)! },
    workflows: workflows && {
      ...workflows,
      saved: others(workflows.saved)!,
      rules: others(workflows.rules),
      places: others(workflows.places),
      answering: others(workflows.answering),
    },
  };
}
