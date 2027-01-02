import {
  asLesson,
  changesFile,
  compassKinds,
  compassProblem,
  linesAfter,
  targetProblem,
  toDecide,
} from "../../../shared/compass.ts";
import {
  hiddenTitle,
  leakIn,
  learnerOf,
  noLearner,
} from "../../../shared/lessons.ts";
import {
  compassPaths,
  type Compass,
  type CompassHead,
  type CompassRequest,
  type CompassView,
} from "../../../shared/schema/compass.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import { type DuckyProject } from "../../../shared/schema/projects.ts";
import { tasksOf } from "../../../services/index.ts";
import { ago, commitId } from "../data/basics.ts";
import { laterResult, proposed, views } from "../data/compass.ts";
import { openPull } from "../opened.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withRun } from "../runs.ts";
import { change, changed, read } from "../state.ts";
import { startAgent } from "./launch.ts";
import { projectOf } from "./projects.ts";

const gone = "These proposals are not there any more. Refresh the page.";

const refuse = (status: number, message: string): never => {
  throw new Refusal(status, message);
};

const viewOf = (projectId: string): CompassView =>
  views[projectId] ?? {
    projectId,
    files: {
      principles: {
        path: compassPaths.principles,
        state: "missing",
        lines: [],
      },
      goals: { path: compassPaths.goals, state: "missing", lines: [] },
    },
    counts: { principles: [], none: 0 },
    ...{ kept: 0, decisions: {}, testable: false },
  };

function save(projectId: string, more: Partial<CompassView>) {
  const next = { ...viewOf(projectId), ...more };
  const { proposal } = next;
  const lines = proposal?.principles ?? [];
  views[projectId] = {
    ...next,
    // The demo never merges its pull request.
    testable:
      ["proposed", "applied"].includes(proposal?.state.kind ?? "") &&
      changesFile(lines) &&
      linesAfter(lines).length > 0,
  };
  changed();
}

const find = (id: string) =>
  Object.values(views).find((v) => v.proposal?.id === id)?.proposal;

// The accepted lines as the launch writes them, in the files of their project.
export const acceptedLines = (id: string) => {
  const proposal = find(id);
  const files = proposal && viewOf(proposal.projectId).files;
  return (
    files &&
    asLesson(proposal, {
      ...{ principles: files.principles.path, goals: files.goals.path },
    })
  );
};

const known = (id: string) => find(id) ?? refuse(404, gone);

const saveProposal = (value: Compass, more: Partial<Compass>) =>
  save(value.projectId, { proposal: { ...value, ...more } });

// What the overview shows of them.
export const headsOf = (projects: DuckyProject[]) =>
  projects.flatMap(({ id: projectId }): CompassHead[] => {
    const { proposal, test } = viewOf(projectId);
    if (!proposal && !test) return [];
    const state = proposal?.state;
    return [
      {
        ...{ projectId, id: proposal?.id, test: test?.state.kind },
        state: state?.kind === "closed" ? undefined : state?.kind,
        waits:
          state?.kind === "proposed"
            ? toDecide(proposal!).length +
              proposal!.questions.filter((q) => !q.answer).length
            : 0,
        launch: state?.kind === "applied" ? state.launch : undefined,
        at: state && "at" in state ? state.at : undefined,
      },
    ];
  });

function start(projectId: string, profile: ApprovedLaunch["profile"]) {
  const { sourceId } = projectOf(projectId);
  const { id, instructions, settings } =
    learnerOf(read().bots, sourceId) ?? refuse(409, noLearner);
  const requestId = crypto.randomUUID();
  change((old) =>
    startAgent(old, {
      ...{ requestId, projectId, profile, ...settings },
      ...{ bot: { id, instructions }, instructions: "", prompt: "" },
    }),
  );
  return requestId;
}

// Whether the owner stopped the agent meanwhile. If not, its work ends here.
function wasStopped(launch: string) {
  const agent = read().agents.find((a) => a.launchId === launch);
  if (agent?.stage === "Stopped") return true;
  change((old) => ({
    ...old,
    agents: old.agents.map((a) =>
      a.launchId === launch
        ? { ...a, status: "done", stage: "Done", updatedAt: ago(0) }
        : a,
    ),
    assignments: old.assignments!.map((a) =>
      a.requestId === launch ? { ...a, ended: true } : a,
    ),
  }));
  return false;
}

const stopped = () => ({
  ...{ kind: "stopped" as const, at: ago(0) },
  reason: "The agent was stopped, or its tool has no record that it finished.",
});

function propose(projectId: string) {
  const { proposal } = viewOf(projectId);
  if (proposal?.state.kind === "working")
    refuse(409, "An agent already looks for proposals.");
  if (
    proposal?.state.kind === "proposed" &&
    (toDecide(proposal).length || !proposal.questions.some((q) => q.answer))
  )
    refuse(409, "Decide about the proposals first, or close them.");
  const id = start(projectId, "compass-finder");
  const none = { principles: [], goals: [], questions: [] };
  save(projectId, {
    proposal: {
      ...{ id, projectId, createdAt: ago(0), ...none },
      state: { kind: "working" },
    },
  });
  setTimeout(() => {
    const value = find(id);
    if (value?.state.kind !== "working") return;
    if (wasStopped(id)) return saveProposal(value, { state: stopped() });
    // Only one project of the demo has decisions to read.
    if (projectId === "plants") save(projectId, proposed(id));
    else saveProposal(value, { state: { kind: "empty", at: ago(0) } });
  }, 4000);
}

function decide({
  answer,
  fields,
  id,
  line: lineId,
}: Extract<CompassRequest, { type: "decide" }>) {
  const value = known(id);
  if (value.state.kind !== "proposed") refuse(409, gone);
  const kind =
    compassKinds.find((k) => value[k].some((l) => l.id === lineId)) ??
    refuse(404, gone);
  const titles = read().tasks.flatMap((t) =>
    tasksOf(t.id).private ? [hiddenTitle(t.id, t.title)] : [],
  );
  const leak = Object.values(fields ?? {})
    .flatMap((text) => leakIn(text, titles) ?? [])
    .at(0);
  if (leak)
    refuse(
      400,
      `The line has ${leak}. Everybody who can read the repository would see it, so leave it out.`,
    );
  const line = value[kind].find((l) => l.id === lineId)!;
  const next = { ...line, answer, fields: { ...line.fields, ...fields } };
  const problem = answer === "accepted" && targetProblem(next, kind);
  if (problem) refuse(409, problem);
  saveProposal(value, {
    [kind]: value[kind].map((l) => (l === line ? next : l)),
  });
}

function test(projectId: string, proposal?: string) {
  const { files, test: last } = viewOf(projectId);
  if (last?.state.kind === "writing" || last?.state.kind === "testing")
    refuse(409, "A test runs already.");
  if (!proposal && files.principles.state !== "ready")
    refuse(
      409,
      "There are no principles that Ducky can read. Accept some, or correct the file.",
    );
  const id = start(projectId, "compass-writer");
  const running: NonNullable<CompassView["test"]> = {
    ...{ id, createdAt: ago(0), from: proposal ?? "file", old: false },
    ...{ like: 0, different: 0, none: 0, cases: [] },
    state: { kind: "writing" },
  };
  save(projectId, { test: running });
  // One agent writes the situations, and another one answers them.
  setTimeout(() => {
    if (wasStopped(id))
      return save(projectId, { test: { ...running, state: stopped() } });
    const launch = start(projectId, "compass-tester");
    save(projectId, {
      test: { ...running, state: { kind: "testing", launch } },
    });
    setTimeout(
      () =>
        save(projectId, {
          test: wasStopped(launch)
            ? { ...running, state: stopped() }
            : {
                ...{ ...running, ...laterResult },
                state: { kind: "done", at: ago(0), launch },
              },
        }),
      4000,
    );
  }, 4000);
}

function judge({
  case: caseId,
  test: id,
  wrong,
}: Extract<CompassRequest, { type: "judge" }>) {
  const view =
    Object.values(views).find((v) => v.test?.id === id) ??
    refuse(404, "This test is not there any more. Refresh the page.");
  save(view.projectId, {
    // An answer that is wrong is in no later test.
    kept: view.kept - 1,
    test: {
      ...view.test!,
      cases: view.test!.cases.map((c) =>
        c.id === caseId ? { ...c, judged: wrong } : c,
      ),
    },
  });
}

function reopen(id: string) {
  const value = known(id);
  if (value.state.kind !== "applied") return refuse(409, gone);
  const { at, launch } = value.state;
  // Nobody can resume the old workflow beside the next one.
  change((old) => withRun(old, launch, (run) => ({ ...run, dismissed: true })));
  saveProposal(value, { state: { kind: "proposed", at } });
}

export const isCompass = (id: string) => !!find(id);

export function checkCompass({ lessons }: ApprovedLaunch) {
  const problem = compassProblem(find(lessons!));
  if (problem) refuse(409, problem);
}

// An agent writes the accepted lines, then opens its pull request.
export function applyCompass(launch: ApprovedLaunch) {
  saveProposal(known(launch.lessons!), {
    state: { kind: "applied", at: ago(0), launch: launch.requestId },
  });
  setTimeout(openPull, 4000, launch, {
    number: 96,
    title: "Add the principles and the goals",
    headRefOid: commitId("ab96"),
  });
}

function handle(request: CompassRequest) {
  switch (request.type) {
    case "propose":
      return propose(request.projectId);
    case "decide":
      return decide(request);
    case "order": {
      const value = known(request.id);
      return saveProposal(value, {
        [request.kind]: request.lines.flatMap(
          (id) => value[request.kind].find((l) => l.id === id) ?? [],
        ),
      });
    }
    case "answer": {
      const value = known(request.id);
      return saveProposal(value, {
        questions: value.questions.map((q) =>
          q.id === request.question ? { ...q, answer: request.text } : q,
        ),
      });
    }
    case "paths": {
      const { goals, principles, projectId } = request;
      const { files } = viewOf(projectId);
      const at = (kind: "goals" | "principles", path: string) =>
        path === files[kind].path
          ? files[kind]
          : { path, state: "missing" as const, lines: [] };
      return save(projectId, {
        files: {
          principles: at("principles", principles),
          goals: at("goals", goals),
        },
      });
    }
    case "test":
      return test(request.projectId, request.proposal);
    case "judge":
      return judge(request);
    case "close": {
      const { projectId } = known(request.id);
      return save(projectId, { proposal: undefined });
    }
    case "reopen":
      return reopen(request.id);
  }
}

export const compass: Route[] = [
  {
    method: "GET",
    path: "/api/compass",
    answer: ({ query }) => viewOf(projectOf(query.get("project")!).id),
  },
  {
    method: "POST",
    path: "/api/compass",
    answer: ({ value }: Call<CompassRequest>) => handle(value),
  },
];
