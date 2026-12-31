// Makes the launches of a split: its two agents, and each part with its text.
import { randomUUID } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import { firstOf } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type KindId } from "../shared/schema/kinds.ts";
import {
  approvedLaunch,
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  type Part,
  type Split,
  type splitUses,
  type WalkStep,
} from "../shared/schema/splits.ts";
import {
  afterOf,
  cleanAlongside,
  longPart,
  tooLong,
  workOf,
} from "../shared/splits.ts";
import { designerAt } from "../shared/workflows-bots.ts";
import { followedBy } from "../shared/workflows-steps.ts";
import { toTask } from "../shared/written.ts";
import {
  launchFor,
  promptFor,
  readTeam,
  type Team,
} from "./roadmaps-prepare.ts";
import { Refusal } from "./refusal.ts";
import { apart } from "./roadmaps-shape.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

// Why a part starts without the design that its project has.
const withoutDesign = "A part of a split has no design of its own.";

export const now = () => new Date().toISOString();

// Another try of an agent that only prepares the split. Its key opens what the new ID says.
export function newStep(
  use: (typeof splitUses)[number],
  {
    build,
    id,
    taskId,
    title,
  }: Pick<Split, "build" | "id" | "taskId" | "title">,
  bot: Bot,
  { project, services }: { project: DuckyProject; services: Services },
): WalkStep {
  const { computer } = build.launch;
  const request: LaunchRequest = {
    ...{ requestId: randomUUID(), projectId: project.id, taskId, profile: use },
    ...(computer && { computer }),
    ...bot.settings,
    bot: { id: bot.id, instructions: bot.instructions },
    ...{ includeRelated: false, instructions: "" },
  };
  return {
    ...{ key: use === "task-researcher" ? "research" : "propose", taskId },
    ...{ title, after: [], since: now(), state: { kind: "waiting" } },
    launch: approvedLaunch.parse({
      ...request,
      prompt: promptFor(request, project, services.writtenTasks(taskId)),
    }),
  };
}

export function createSplitPreparing(services: Services, stores: Stores) {
  const { bots, projects, workflows, written } = stores;

  const projectOf = ({ projectId }: Pick<Split, "projectId">) => {
    const project = projects.list().find((p) => p.id === projectId);
    if (!project)
      throw new Refusal(404, "Its project is not in Ducky any more.");
    return project;
  };

  // The one that the project already uses for this comes first.
  function botFor(kind: KindId, { sourceId }: DuckyProject, first?: Bot) {
    if (first?.kind === kind) return first;
    return botsOf(bots.list(), sourceId).find((b) => b.kind === kind);
  }

  // The one that designs in this project, or the first one of its kind.
  const architectOf = (project: DuckyProject) =>
    botFor(
      "architect",
      project,
      designerAt(followedBy(project, workflows.list()), bots.list()),
    );

  // Nothing started for it, so its text and its place can still change.
  const isFree = ({ launch, state }: Part) =>
    ["waiting", "stopped"].includes(state.kind) &&
    !projects.assignment(firstOf(launch).requestId);

  // Its launch and its saved work have the same text, so every agent reads the same.
  function launchOf(split: Split, part: Part, team: Team): ApprovedLaunch {
    const { launch } = split.build;
    const { review = [], final } = launch.workflow ?? {};
    const chosen = review.flatMap((r) => r.bot?.id ?? []);
    // Those that only an approved design starts.
    const later = review.flatMap((r) =>
      r.withDesign && r.bot ? [r.bot.id] : [],
    );
    const { computer, orchestrator, provider, model, reasoning } = launch;
    return launchFor(
      {
        ...{ projectId: split.projectId, taskId: part.taskId },
        ...{ profile: launch.profile, orchestrator, provider, model },
        ...{ reasoning, account: launch.account, bot: launch.bot },
        ...(computer && { computer }),
        includeRelated: false,
        // With a design, only its Architect had the direction.
        instructions: launch.designer?.instructions ?? launch.instructions,
      },
      {
        ...team,
        workflow: { ...team.workflow, on: !!launch.workflow },
        reviewers: team.reviewers.filter(
          ({ id }) =>
            chosen.includes(id) && (part.design || !later.includes(id)),
        ),
      },
      {
        final: final ? { byYou: final.byYou } : false,
        known: part.launch,
        tasks: [toTask(workOf(split, part, team.project.sourceId))],
        withDesign: later,
        without: part.design ? undefined : withoutDesign,
      },
    );
  }

  // The only place that writes the text of a part: in its prompts, and in the work that later
  // steps read. Each text names the others, so every part that did not start gets a new one.
  // Nothing waits here, so no other change of the split is lost.
  function saveParts(split: Split, team: Team, before = split.parts): Split {
    const cleaned = afterOf(cleanAlongside(split.parts, before));
    // One that started keeps what it waited for.
    const placed = cleaned.map((part, i) =>
      isFree(part) ? part : split.parts[i],
    );
    const next = { ...split, parts: placed };
    const long = placed.find((p) => isFree(p) && tooLong(next, p));
    if (long) throw new Refusal(400, longPart(long.title, tooLong(next, long)));
    const parts = placed.map((part) =>
      isFree(part) ? { ...part, launch: launchOf(next, part, team) } : part,
    );
    const saved = { ...next, parts };
    // Before the approval, no agent reads it. A later look at a project shows no sub task
    // that nobody approved.
    if (split.state.kind === "running")
      for (const part of parts)
        if (isFree(part))
          written.save(workOf(saved, part, team.project.sourceId));
    return saved;
  }

  // Why this project cannot give a part a design.
  function whyNoDesign({ build }: Split, { designer }: Team) {
    if (!designer) return "No Architect writes a design in this project.";
    const builder = bots.list().find((b) => b.id === build.launch.bot?.id);
    return builder && apart(designer, builder);
  }

  return {
    ...{ architectOf, botFor, isFree, projectOf, saveParts, whyNoDesign },
    team: (split: Pick<Split, "projectId">) =>
      readTeam(services, stores, projectOf(split)),
    step: (use: (typeof splitUses)[number], split: Split, bot: Bot) =>
      newStep(use, split, bot, { project: projectOf(split), services }),
  };
}

export type SplitPreparing = ReturnType<typeof createSplitPreparing>;
