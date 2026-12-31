import { codeName } from "../../services/index.ts";
import { chiefOf, choiceOf } from "../../shared/blocked.ts";
import { botsOf } from "../../shared/bots.ts";
import { mergerNames, mergingOf } from "../../shared/final.ts";
import { taskWriters } from "../../shared/launch.ts";
import { learnerOf } from "../../shared/lessons.ts";
import { limitsOf } from "../../shared/limits.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { chooserNames } from "../../shared/reviewer-choice.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { hasUse } from "../../shared/schema/kinds.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type RuleState } from "../../shared/schema/rule-parts.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import {
  author,
  type TriggerId,
  type Workflow,
} from "../../shared/schema/workflows.ts";
import { hasCode } from "../../shared/tasks.ts";
import {
  apartFrom,
  botsAt,
  healerOf,
  misfit,
  titleAt,
  triggers,
  useAt,
  usesIn,
  workersAt,
  workflowOf,
} from "../../shared/workflows-bots.ts";
import { authorName } from "../../shared/workflows-words.ts";
import { answererIn, answererNames } from "./blocked.ts";
import { compassLineOf, compassTitle } from "./compass.ts";
import { gardenLineOf, gardenTitle } from "./garden.ts";
import { writerOf } from "./lessons.ts";
import { counted } from "./results.ts";

// The lines of the workflow of a project, and what each one says while it is closed.

export type Mark = "on" | "off" | "you";

export type WorkflowLineId =
  | "design"
  | "code"
  | "pull"
  | "review"
  | "fix"
  | "final"
  | "merge"
  | "conflicts"
  | "blocked"
  | "lessons"
  | "garden"
  | "compass";

export type WorkflowLine = {
  id: WorkflowLineId;
  title: string;
  mark: Mark;
  // Who does it, or a few words.
  bots?: Bot[];
  says?: string;
  // What it does, when that is not the usual.
  only?: string;
  // Why the step does not work, or only in part, and what solves it: another line, the bots
  // of the project, or to remove what does not fit any more. An open line shows it.
  note?: { text: string; go?: "review" | "final" | "team"; remove?: true };
  // What a bot must do here, when the project has none that can.
  missing?: ProfileId[];
};

export const inEach = "In each project";
const nobody = "Nobody";
const you = "You";
const broken = "Cannot work";

const listed = new Intl.ListFormat("en");

// The workflow of a project as the page shows and saves it.
export function setupOf(project: DuckyProject, data: Snapshot) {
  const { sourceId } = project;
  const inTeam = isTeamId(sourceId);
  const bots = botsOf(data.bots, sourceId);
  const saved = workflowOf(data.workflows?.saved, sourceId);
  const reviewers = botsAt("review", saved, bots);
  const place = reviewPlaceOf(data.workflows?.places, sourceId);
  const only = (id: "fix" | "final" | "conflicts") =>
    saved[id] === author ? author : botsAt(id, saved, bots).at(0)?.id;
  // Without a code service, there is no pull request, and the work ends on this Mac.
  const stays = !inTeam && !hasCode(project);
  return {
    ...{ bots, inTeam, reviewers, saved, stays },
    inDucky: stays || place.in === "ducky",
    corrects: place.corrects ?? "all",
    // Without a Chief of Staff, all of them start. Each project that follows a team has its own.
    chooses:
      inTeam || chiefOf(data.bots, sourceId, saved.final)
        ? (place.chooses ?? "all")
        : "all",
    most: limitsOf(data.limits, sourceId).reviewers,
    // A bot that was deleted or got another kind leaves its step.
    workflow: {
      ...saved,
      design: botsAt("design", saved, bots).at(0)?.id,
      review: reviewers.length ? reviewers.map((b) => b.id) : undefined,
      uses: usesIn(saved, reviewers),
      fix: only("fix"),
      final: only("final"),
      ci: healerOf(saved, bots)?.id,
      conflicts: only("conflicts"),
    } satisfies Workflow,
  };
}

// Whether something is wrong with a step, and not only waiting for the owner.
export const cannotWork = ({ mark, missing, note, says }: WorkflowLine) =>
  says === broken || !!note?.remove || (mark === "you" && !!missing);

export type WorkflowSetup = ReturnType<typeof setupOf>;

// Some reviewers write their findings only in their answer.
function quietNote({ inDucky, reviewers }: WorkflowSetup, repository: string) {
  // Ducky gets every finding there.
  const quiet = inDucky ? [] : reviewers.filter((b) => !b.comments);
  if (!quiet.length) return;
  const post = `${listed.format(quiet.map((b) => b.name))} ${quiet.length > 1 ? "do" : "does"} not post comments on ${codeName(repository)}`;
  const all = quiet.length === reviewers.length;
  return {
    all,
    text: all
      ? `${post}, so nothing arrives here.`
      : `${post}, so those findings stay in the answer of the agent.`,
  };
}

export function workflowLines(
  project: DuckyProject,
  data: Snapshot,
  setup: WorkflowSetup,
): Record<"steps" | "anyTime", WorkflowLine[]> {
  const { sourceId } = project;
  const { bots, inDucky, inTeam, reviewers, saved, stays, workflow } = setup;

  // A step that bots do.
  function step(id: TriggerId, own?: Partial<WorkflowLine>): WorkflowLine {
    const { author: byAuthor, uses } = triggers.find((t) => t.id === id)!;
    const here = botsAt(id, workflow, bots);
    const misfits = bots
      .filter((b) => workersAt(id, saved).includes(b.id))
      .flatMap((b) => misfit(id, b) ?? []);
    const isAuthor = workersAt(id, workflow).includes(author);
    const line: WorkflowLine = {
      id,
      title: titleAt(id),
      mark: here.length || isAuthor ? "on" : "off",
      bots: here,
      says: isAuthor ? authorName : here.length ? undefined : nobody,
      missing:
        byAuthor || bots.some((b) => useAt(id, b.kind)) ? undefined : uses,
      ...own,
    };
    return misfits.length
      ? {
          ...line,
          mark: "you",
          says: here.length ? undefined : broken,
          note: { text: misfits.join(" "), remove: true },
        }
      : line;
  }

  function design() {
    const apart = apartFrom(workflow, bots);
    return step(
      "design",
      apart
        ? {
            ...{ mark: "you", bots: [], says: broken },
            note: {
              text: `${apart} Change the tool of one of them.`,
              go: "team",
            },
          }
        : {},
    );
  }

  function code(): WorkflowLine {
    const uses = taskWriters.map((p) => p.id);
    const known =
      inTeam || bots.some((b) => uses.some((use) => hasUse(b.kind, use)));
    return {
      ...{ id: "code", title: "Code" },
      ...(known
        ? { mark: "on", says: "The bot that you choose" }
        : { mark: "you", says: nobody, missing: uses }),
    };
  }

  const pull: WorkflowLine = {
    ...{ id: "pull", title: "Pull request" },
    ...(workflow.openPR
      ? { mark: "on", says: "Opens by itself" }
      : { mark: "you", says: you }),
  };

  function fix() {
    if (!workflow.fix) return step("fix");
    if (!reviewers.length)
      return step("fix", {
        ...{ mark: "off", bots: [], says: "Nobody reviews" },
        note: { text: "No bot reviews, so this starts nothing.", go: "review" },
      });
    const quiet = quietNote(setup, project.repository);
    return step("fix", {
      ...(setup.corrects === "bugs" && { only: "bugs and missing tests" }),
      ...(quiet && { note: { text: quiet.text, go: "review" } }),
      ...(quiet?.all && { mark: "you", bots: [], says: broken }),
    });
  }

  function merge(): WorkflowLine {
    const line = { id: "merge", title: "Merge" } as const;
    if (inTeam) return { ...line, mark: "on", says: inEach };
    const { by } = mergingOf(data.workflows?.merging, sourceId);
    if (stays || (by === "you" && workflow.final))
      return { ...line, mark: "you", says: you };
    if (workflow.final) return { ...line, mark: "on", says: mergerNames.lead };
    return {
      ...{ ...line, mark: "you", says: by === "you" ? you : broken },
      note: {
        text: "Ducky merges nothing without a final check.",
        go: "final",
      },
    };
  }

  function blocked(): WorkflowLine {
    const by = inTeam
      ? (choiceOf(data.workflows?.answering, sourceId) ?? "you")
      : answererIn(data, sourceId).by;
    return {
      ...{ id: "blocked", title: "Blocked agent" },
      mark: by === "lead" ? "on" : "you",
      says: by === "lead" ? answererNames.lead : you,
    };
  }

  const steps = [
    design(),
    code(),
    ...(inDucky || stays ? [] : [pull]),
    step("review", {
      ...(setup.chooses === "lead" &&
        reviewers.length > 1 && {
          only: `that the ${chooserNames.lead} chooses`,
        }),
    }),
    fix(),
    ...(inDucky && !stays ? [pull] : []),
    step("final"),
    merge(),
  ];
  const anyTime = [...(stays ? [] : [step("conflicts")]), blocked()];
  const off = (line: WorkflowLine) => ({ ...line, mark: "off" as const });
  return {
    steps: workflow.on ? steps : steps.map(off),
    anyTime: [
      ...(workflow.on ? anyTime : anyTime.map(off)),
      // The switch of the workflow does not stop it.
      ...(stays
        ? []
        : [
            lessons(project, data),
            garden(project, data),
            compass(project, data),
          ]),
    ],
  };
}

// How far the cleanups of the Gardener are.
function garden(project: DuckyProject, data: Snapshot): WorkflowLine {
  const line = { id: "garden", title: gardenTitle } as const;
  return isTeamId(project.sourceId)
    ? { ...line, mark: "on", says: inEach }
    : { ...line, ...gardenLineOf(project, data) };
}

// How far the principles and the goals are.
function compass(project: DuckyProject, data: Snapshot): WorkflowLine {
  const line = { id: "compass", title: compassTitle } as const;
  if (isTeamId(project.sourceId)) return { ...line, mark: "on", says: inEach };
  return {
    ...line,
    ...compassLineOf(
      data.compass?.find((c) => c.projectId === project.id),
      !!learnerOf(data.bots, project.sourceId),
      data,
    ),
  };
}

// Such as "14 rules · 2 come back". Nothing when the project has none of them any more.
function followedText({ back, early, less, never }: Record<RuleState, number>) {
  const total = back + early + less + never;
  if (!total) return;
  const returns = back && `${back} ${back === 1 ? "comes" : "come"} back`;
  return [counted(total, "rule"), returns].filter(Boolean).join(" · ");
}

// How far the rules from the reviews are.
function lessons(project: DuckyProject, data: Snapshot): WorkflowLine {
  const line = { id: "lessons", title: "Rules from the reviews" } as const;
  if (isTeamId(project.sourceId)) return { ...line, mark: "on", says: inEach };
  const lesson = data.lessons?.list.find((l) => l.projectId === project.id);
  switch (lesson?.state.kind) {
    case "waiting":
      return { ...line, mark: "on", says: "Waits to start" };
    case "working":
      return { ...line, mark: "on", says: "An agent reads" };
    case "stopped":
      return { ...line, mark: "you", says: "Stopped" };
    case "proposed":
      return {
        ...{ ...line, mark: "you" },
        says: `${counted(lesson.rules.length, "proposal")} for you`,
      };
    case "applied": {
      const { kind } = writerOf(lesson, data)!;
      if (kind === "ended")
        return { ...line, mark: "you", says: "Not in the project yet" };
      if (kind === "works")
        return { ...line, mark: "on", says: "An agent writes them" };
    }
  }
  if (!learnerOf(data.bots, project.sourceId))
    return { ...line, mark: "off", says: nobody };
  const followed = data.lessons?.followed?.find(
    (f) => f.projectId === project.id,
  );
  const says = followed && followedText(followed.states);
  return data.lessons?.weekly.includes(project.id)
    ? { ...line, mark: "on", says: says ?? "Every week" }
    : { ...line, mark: "off", says: says ?? "When you ask" };
}
