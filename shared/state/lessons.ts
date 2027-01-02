import { isLaunchBranch } from "../launch.ts";
import { agentOf, endOf } from "../launches.ts";
import { applyProblem, stillWritten } from "../lessons.ts";
import { pullsProblem, repositoryOf } from "../links.ts";
import { type Lesson, type LessonRequest } from "../schema/lessons.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { pullMerged } from "../workflows-words.ts";

// Why the rules cannot be applied now. `asked` are those of the form, and `requestId` the
// launch of this form, which it can send again.
export function lessonProblem(
  asked: Lesson,
  { lessons }: Snapshot,
  requestId?: string,
) {
  const now = lessons?.list.find((l) => l.id === asked.id);
  if (now?.state.kind === "applied" && now.state.launch === requestId) return;
  return applyProblem(now ?? { rules: [], state: { kind: "working" } });
}

// Who writes the accepted rules, and how far it is.
export function writerOf({ projectId, state }: Lesson, data: Snapshot) {
  if (state.kind !== "applied") return;
  const { assignments, errors, projects, prs, workflows } = data;
  const repository = projects
    ?.find((p) => p.id === projectId)
    ?.repository.toLowerCase();
  const launch = assignments?.find((a) => a.requestId === state.launch);
  const run = workflows?.runs.find((r) => r.id === state.launch);
  const open = prs.find((p) =>
    run?.pull
      ? p.url.toLowerCase() === run.pull.url.toLowerCase()
      : repositoryOf(p.url) === repository &&
        p.isCrossRepository === false &&
        isLaunchBranch(state.launch, p.branch),
  );
  const pull = run?.pull ?? open;
  const ended = run?.state.kind === "stopped" && run.state;
  // `endOf` waits a minute for an agent that just started. A workflow that stopped already
  // tells more.
  const status = launch && agentOf(launch, data)?.status;
  const works = ended
    ? status === "running" || status === "waiting"
    : !!run || (!!launch && endOf(launch, data) === undefined);
  const isMerged = ended && ended.reason === pullMerged;
  return {
    ...{ launch, run, open, pull },
    kind:
      open || (pull && (!ended || isMerged || pullsProblem(errors)))
        ? ("written" as const)
        : works && !pull
          ? ("works" as const)
          : // Its pull request was merged or closed, or there was none.
            ("ended" as const),
  };
}

// Why another lesson would hide the accepted rules. Without a workflow, only the server can
// find what became of them.
export function unwritten(lesson: Lesson, data: Snapshot) {
  const { kind, pull, run } = writerOf(lesson, data) ?? {};
  if (kind === "works") return stillWritten.works;
  if (kind === "ended" && run && !pull) return stillWritten.left;
}

// What Ducky knows once it accepted a request.
export function withLesson(data: Snapshot, request: LessonRequest): Snapshot {
  const { list, weekly } = data.lessons ?? { list: [], weekly: [] };
  const change = (id: string, next: (lesson: Lesson) => Lesson[]) => ({
    ...data,
    lessons: {
      ...data.lessons,
      ...{ weekly, list: list.flatMap((l) => (l.id === id ? next(l) : l)) },
    },
  });
  switch (request.type) {
    case "learn":
    // The snapshot does not have the corrections.
    case "never":
      return data;
    case "weekly": {
      const others = weekly.filter((id) => id !== request.projectId);
      return {
        ...data,
        lessons: {
          ...data.lessons,
          list,
          weekly: request.on ? [...others, request.projectId] : others,
        },
      };
    }
    case "decide": {
      const { answer, id, rule, text } = request;
      return change(id, (l) => [
        {
          ...l,
          rules: l.rules.map((r) =>
            r.id === rule ? { ...r, answer, text: text?.trim() ?? r.text } : r,
          ),
        },
      ]);
    }
    case "close":
      return change(request.id, () => []);
    case "reopen":
      return change(request.id, (l) => [
        {
          ...l,
          state:
            l.state.kind === "applied"
              ? { kind: "proposed", at: l.state.at }
              : l.state,
        },
      ]);
  }
}

export function lessonNotice(request: LessonRequest) {
  switch (request.type) {
    case "learn":
      return "An agent starts to read the reviews";
    case "weekly":
      return request.on
        ? "It learns every week"
        : "It does not learn by itself";
    case "decide":
      return request.answer === "accepted"
        ? "Rule accepted"
        : request.answer === "refused"
          ? "Rule refused"
          : "Rule saved";
    case "close":
      return "Closed";
    case "reopen":
      return "The proposals wait for you again";
    case "never":
      return request.on
        ? "An agent will read it"
        : "It is one correction again";
  }
}
