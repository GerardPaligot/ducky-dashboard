// The changes of the bots and the workflow of one place: a project, or a team. The server
// refuses here what no form sends, and everything that follows a team is computed from the
// result.
import { renameProblem, withRenames } from "./bot-names.ts";
import { botsOf, deletedBot, namesake, nameTaken, withBots } from "./bots.ts";
import { limitsOf, reviewersName, withLimit } from "./limits.ts";
import { alwaysNote, alwaysReviews } from "./rules.ts";
import { type LimitRequest } from "./schema/limits.ts";
import { isTeamId, type TeamEdit } from "./schema/team.ts";
import {
  author,
  type Workflow,
  type WorkflowRequest,
} from "./schema/workflows.ts";
import { copyOf, withWork, type Places } from "./team.ts";
import {
  botsAt,
  misfit,
  removeFirst,
  triggers,
  useAt,
  workersAt,
  workflowOf,
} from "./workflows-bots.ts";

export type WorkEdit = Extract<
  WorkflowRequest,
  { type: "save" | "rule" | "place" }
>;

export type ReviewersEdit = Extract<LimitRequest, { type: "reviewers" }>;

// The place that an edit changes. Absent for a bot that is not there any more.
export function placeOfEdit(edit: TeamEdit, places: Places) {
  if (edit.on === "copy") return edit.request.to;
  if (edit.on === "reviewers") return (edit.request as ReviewersEdit).sourceId;
  if (edit.on === "workflow") {
    const request = edit.request as WorkEdit;
    return request.type === "save"
      ? request.workflow.sourceId
      : request.sourceId;
  }
  const { request } = edit;
  if (request.type === "save") return request.bots[0].sourceId;
  if (request.type === "rename") return request.sourceId;
  return places.bots?.find((b) => b.id === request.id && !b.deleted)?.sourceId;
}

export function workflowProblem(workflow: Workflow, places: Places) {
  const { sourceId } = workflow;
  const { reviewers } = limitsOf(places.limits, sourceId);
  const chosen = workersAt("review", workflow).length;
  if (chosen > reviewers)
    return `“${reviewersName}” is ${reviewers}. ${removeFirst(chosen, reviewers)}`;
  const own = botsOf(places.bots, sourceId);
  for (const { id } of triggers)
    for (const worker of workersAt(id, workflow)) {
      if (worker === author) continue;
      const bot = own.find((b) => b.id === worker);
      const reason = bot
        ? misfit(id, bot)
        : "This bot is no longer in this project. Choose another one.";
      if (reason) return reason;
    }
}

export function ruleProblem(
  { botId, rule, sourceId }: Extract<WorkEdit, { type: "rule" }>,
  { bots, workflows }: Places,
) {
  if (!rule) return;
  const workflow = workflowOf(workflows?.saved, sourceId);
  const reviewers = botsAt("review", workflow, bots);
  const place = reviewers.findIndex((b) => b.id === botId);
  if (place < 0) return "This bot does not review in this project any more.";
  if (place === alwaysReviews(reviewers.map((b) => useAt("review", b.kind))))
    return alwaysNote(reviewers[place].name);
}

export function reviewersProblem(
  { reviewers, sourceId }: ReviewersEdit,
  places: Places,
) {
  const workflow = workflowOf(places.workflows?.saved, sourceId);
  const chosen = botsAt("review", workflow, places.bots).length;
  if (chosen > reviewers) return removeFirst(chosen, reviewers);
}

// A workflow with a lower number of reviewers. The page does not show a bot that has
// another kind now, so the owner could not remove it.
export function withinLimit(
  workflow: Workflow,
  bots: Places["bots"],
  reviewers: number,
): Workflow {
  if ((workflow.review ?? []).length <= reviewers) return workflow;
  const review = botsAt("review", workflow, bots).map((b) => b.id);
  return { ...workflow, review: review.length ? review : undefined };
}

// Why an edit cannot be saved in its own place. What the projects that follow say comes
// after it.
export function editProblem(
  edit: TeamEdit,
  places: Places,
): string | undefined {
  if (edit.on === "reviewers")
    return reviewersProblem(edit.request as ReviewersEdit, places);
  if (edit.on === "workflow") {
    const request = edit.request as WorkEdit;
    if (request.type === "save")
      return workflowProblem(request.workflow, places);
    return request.type === "rule" ? ruleProblem(request, places) : undefined;
  }
  const { bots: known = [] } = places;
  if (edit.on === "copy") {
    const { bots: chosen, from, to } = edit.request;
    const { bots } = copyOf(edit.request, places);
    // No form sends the ID of a bot of another place, which would lose its own.
    const isElsewhere = ({ id }: { id: string }) =>
      known.some((b) => b.id === id && b.sourceId !== to);
    if (bots.length < chosen.length || chosen.some(isElsewhere))
      return `A bot of ${isTeamId(from) ? "this team" : "this project"} is gone since you opened this form. Check it again.`;
    const taken = bots.find((b) => namesake(bots, b));
    return taken && nameTaken(taken);
  }
  const { request } = edit;
  if (request.type === "delete") return;
  if (request.type === "rename") return renameProblem(request, known);
  const { bots } = request;
  if (new Set(bots.map((b) => b.sourceId)).size > 1)
    return "Change the bots of one project at a time.";
  const next = withBots(known, bots);
  for (const bot of bots) {
    const old = known.find((b) => b.id === bot.id);
    if (old && (old.deleted || old.sourceId !== bot.sourceId))
      return "This bot was deleted. Create a new one.";
    if (namesake(next, bot)) return nameTaken(bot);
  }
}

// Every place after an edit that has no problem.
export function withEdit(places: Places, edit: TeamEdit): Places {
  const { bots = [], limits, workflows = { saved: [], runs: [] } } = places;
  if (edit.on === "copy") {
    const team = copyOf(edit.request, places);
    // No agent ever had the old ones, so nothing needs their names any more.
    const others = bots.filter((b) => b.sourceId !== edit.request.to);
    return withWork({ ...places, bots: [...others, ...team.bots] }, team);
  }
  if (edit.on === "reviewers") {
    const { reviewers, sourceId } = edit.request as ReviewersEdit;
    return {
      ...places,
      limits: withLimit(limits, edit.request),
      workflows: {
        ...workflows,
        saved: workflows.saved.map((w) =>
          w.sourceId === sourceId ? withinLimit(w, bots, reviewers) : w,
        ),
      },
    };
  }
  if (edit.on === "bots") {
    const { request } = edit;
    if (request.type === "rename")
      return { ...places, bots: withRenames(bots, request.names) };
    return {
      ...places,
      bots:
        request.type === "save"
          ? withBots(bots, request.bots)
          : bots.map((b) => (b.id === request.id ? deletedBot(b) : b)),
    };
  }
  const request = edit.request as WorkEdit;
  const without = <T>(list: T[] | undefined, gone: (one: T) => boolean) =>
    (list ?? []).filter((one) => !gone(one));
  if (request.type === "save") {
    const { workflow } = request;
    const saved = without(
      workflows.saved,
      (w) => w.sourceId === workflow.sourceId,
    );
    return {
      ...places,
      workflows: { ...workflows, saved: [...saved, workflow] },
    };
  }
  if (request.type === "place") {
    const { type: _, ...place } = request;
    const all = without(workflows.places, (p) => p.sourceId === place.sourceId);
    return { ...places, workflows: { ...workflows, places: [...all, place] } };
  }
  const { botId, rule, sourceId } = request;
  const rules = without(workflows.rules, (r) => r.botId === botId);
  return {
    ...places,
    workflows: {
      ...workflows,
      rules: [...rules, ...(rule ? [{ sourceId, botId, ...rule }] : [])],
    },
  };
}
