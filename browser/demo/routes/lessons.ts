import {
  applyProblem,
  hiddenTitle,
  leakIn,
  learnerOf,
  noLearner,
} from "../../../shared/lessons.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import {
  cameBack,
  correctedTwice,
  type Lesson,
  type LessonRequest,
  type LessonState,
} from "../../../shared/schema/lessons.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { tasksOf } from "../../../services/index.ts";
import { unwritten, withLesson } from "../../../shared/state/lessons.ts";
import { ago, commitId } from "../data/basics.ts";
import { corrections } from "../data/garden.ts";
import { learnedRules } from "../data/learned-rules.ts";
import { mergedSince } from "../data/lessons.ts";
import { project } from "../data/roadmaps.ts";
import { openPull } from "../opened.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withRun } from "../runs.ts";
import { change, read } from "../state.ts";
import { startAgent } from "./launch.ts";
import { projectOf } from "./projects.ts";

const gone = "These proposals are not there any more. Refresh the page.";

const refuse = (status: number, message: string): never => {
  throw new Refusal(status, message);
};

const latest = (projectId: string) =>
  read().lessons!.list.find((l) => l.projectId === projectId);

const known = (id: string) =>
  read().lessons!.list.find((l) => l.id === id) ?? refuse(404, gone);

const withState = (
  data: Snapshot,
  id: string,
  state: LessonState,
  more?: Partial<Lesson>,
): Snapshot => ({
  ...data,
  lessons: {
    ...data.lessons!,
    list: data.lessons!.list.map((l) =>
      l.id === id ? { ...l, ...more, state } : l,
    ),
  },
});

// The agent of the demo finds nothing, or the owner stopped it meanwhile.
const answer = (id: string) =>
  change((old) => {
    if (old.lessons!.list.find((l) => l.id === id)?.state.kind !== "working")
      return old;
    const agent = old.agents.find((a) => a.launchId === id);
    if (agent?.stage === "Stopped")
      return withState(old, id, {
        ...{ kind: "stopped", at: ago(0) },
        reason:
          "The agent was stopped, or its tool has no record that it finished.",
      });
    const { pulls } = old.lessons!.list.find((l) => l.id === id)!;
    const next: Snapshot = {
      ...old,
      agents: old.agents.map((a) =>
        a === agent
          ? { ...a, status: "done", stage: "Done", updatedAt: ago(0) }
          : a,
      ),
      assignments: old.assignments!.map((a) =>
        a.requestId === id ? { ...a, ended: true } : a,
      ),
    };
    return withState(
      next,
      id,
      { kind: "empty", at: ago(0) },
      { read: pulls[0]?.mergedAt ?? ago(0) },
    );
  });

function learn(projectId: string) {
  const { sourceId } = projectOf(projectId);
  const { bots, lessons } = read();
  const last = latest(projectId);
  if (last?.state.kind === "working")
    refuse(409, "An agent already reads the reviews of this project.");
  if (last?.state.kind === "proposed")
    refuse(409, "Decide about the proposals first, or close them.");
  const hides = last && unwritten(last, read());
  if (hides) refuse(409, hides);
  const bot = learnerOf(bots, sourceId) ?? refuse(409, noLearner);
  const answered = lessons!.list.find(
    (l) => l.projectId === projectId && l.read,
  );
  const pulls = mergedSince(projectId, answered?.read);
  const own = (corrections[projectId] ?? []).filter((c) => !c.used);
  const isEnough =
    own.some((c) => c.never) ||
    (own.length >= correctedTwice &&
      own.some((c) => c.at > (answered?.createdAt ?? "")));
  if (pulls.length < cameBack && !isEnough)
    refuse(
      409,
      `${pulls.length || "No"} pull request${pulls.length === 1 ? " was" : "s were"} merged since the last time. A problem has to come back in ${cameBack} of them, and Ducky has no new corrections of you, so there is nothing to learn yet.`,
    );
  const id = crypto.randomUUID();
  const value: Lesson = {
    ...{ id, projectId, createdAt: ago(0), rules: [] },
    // Too few of them wait for the next lesson.
    pulls: pulls.length < cameBack ? [] : pulls,
    state: { kind: "working" },
  };
  const { id: botId, instructions, settings } = bot;
  change((old) => {
    const next = startAgent(old, {
      ...{ requestId: id, projectId, profile: "lesson-finder" },
      ...{ ...settings, bot: { id: botId, instructions } },
      ...{ instructions: "", prompt: "" },
    });
    const lessons = next.lessons!;
    return {
      ...next,
      lessons: { ...lessons, list: [value, ...lessons.list] },
    };
  });
  setTimeout(answer, 4000, id);
}

// What the server refuses.
function check(request: LessonRequest) {
  switch (request.type) {
    case "weekly":
      projectOf(request.projectId);
      return;
    case "never": {
      const { correction, projectId } = request;
      const found =
        corrections[projectId]?.find((c) => c.id === correction) ??
        refuse(404, "This correction is not there any more. Refresh the page.");
      if (found.used) refuse(409, "A rule has this correction already.");
      return;
    }
    case "decide": {
      const { rules, state } = known(request.id);
      const titles = read().tasks.flatMap((t) =>
        tasksOf(t.id).private ? [hiddenTitle(t.id, t.title)] : [],
      );
      const leak = leakIn(request.text ?? "", titles);
      if (leak)
        refuse(
          400,
          `The rule has ${leak}. Everybody who can read the repository would see it, so leave it out.`,
        );
      if (!rules.some((r) => r.id === request.rule)) refuse(404, gone);
      if (state.kind !== "proposed") refuse(409, gone);
      return;
    }
    case "close": {
      const { id, state } = known(request.id);
      if (
        state.kind === "working" &&
        read().agents.some((a) => a.launchId === id && a.status === "running")
      )
        refuse(409, "Its agent still works. Stop that agent first.");
      return;
    }
    case "reopen": {
      const { state } = known(request.id);
      if (state.kind !== "applied") return refuse(409, gone);
      const { agents, workflows } = read();
      const run = workflows!.runs.find((r) => r.id === state.launch);
      const agent = agents.find((a) => a.launchId === state.launch);
      if (agent?.status === "running" || run?.state.kind === "waiting")
        refuse(409, "An agent still writes these rules.");
      const number = run?.pull?.number ?? agent?.prNumber;
      if (number) refuse(409, `#${number} has these rules already.`);
    }
  }
}

// Nobody can resume the old workflow beside the next one.
const reopen = (id: string) =>
  change((old) => {
    const { state } = old.lessons!.list.find((l) => l.id === id)!;
    const next = withLesson(old, { type: "reopen", id });
    return state.kind === "applied"
      ? withRun(next, state.launch, (run) => ({ ...run, dismissed: true }))
      : next;
  });

export function checkApply({ lessons }: ApprovedLaunch) {
  const problem = applyProblem(known(lessons!));
  if (problem) refuse(409, problem);
}

export const rulesPull = {
  number: 95,
  title: "Add the rules from the reviews",
  headRefOid: commitId("ab95"),
};

// An agent writes the accepted rules, then opens its pull request.
export function apply(launch: ApprovedLaunch) {
  change((old) =>
    withState(old, launch.lessons!, {
      ...{ kind: "applied", at: ago(0), launch: launch.requestId },
    }),
  );
  setTimeout(openPull, 4000, launch, rulesPull);
}

export const lessons: Route[] = [
  {
    method: "GET",
    path: "/api/lessons/corrections",
    answer: ({ query }) => corrections[query.get("project")!] ?? [],
  },
  {
    method: "GET",
    path: "/api/lessons/rules",
    answer: ({ query }) =>
      query.get("project") === project.id ? learnedRules : [],
  },
  {
    method: "POST",
    path: "/api/lessons",
    answer({ value }: Call<LessonRequest>) {
      if (value.type === "learn") return learn(value.projectId);
      check(value);
      if (value.type === "reopen") return reopen(value.id);
      if (value.type === "never") {
        const { correction, on, projectId } = value;
        corrections[projectId] = corrections[projectId].map((c) =>
          c.id === correction ? { ...c, never: on } : c,
        );
        return;
      }
      change((old) =>
        value.type === "close"
          ? // Kept, so that the next agent knows what was read.
            withState(old, value.id, { kind: "closed", at: ago(0) })
          : withLesson(old, value),
      );
    },
  },
];
