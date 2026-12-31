import {
  asCleanupLesson,
  gardenerOf,
  noGardener,
} from "../../../shared/garden.ts";
import { applyProblem, hiddenTitle, leakIn } from "../../../shared/lessons.ts";
import {
  type GardenLook,
  type GardenRequest,
  type OpenWork,
  type ShownGarden,
} from "../../../shared/schema/garden.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { hasCode } from "../../../shared/tasks.ts";
import { tasksOf } from "../../../services/index.ts";
import {
  gardenHolds,
  gardenOf,
  withGarden,
} from "../../../shared/state/garden.ts";
import { ago, commitId } from "../data/basics.ts";
import { openWork } from "../data/garden.ts";
import { mergedSince } from "../data/lessons.ts";
import { project as plants } from "../data/roadmaps.ts";
import { openPull } from "../opened.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withRun } from "../runs.ts";
import { change, read } from "../state.ts";
import { startAgent } from "./launch.ts";
import { projectOf } from "./projects.ts";

const gone = "This cleanup is not there any more. Refresh the page.";

const noCode = "This needs a project with a code service.";

const refuse = (status: number, message: string): never => {
  throw new Refusal(status, message);
};

const find = (id: string) => read().garden!.cleanups.find((c) => c.id === id);

const known = (id: string) => find(id) ?? refuse(404, gone);

const withLook = (
  data: Snapshot,
  id: string,
  more: Partial<GardenLook>,
): Snapshot => ({
  ...data,
  garden: {
    ...data.garden!,
    looks: data.garden!.looks.map((l) => (l.id === id ? { ...l, ...more } : l)),
  },
});

// The Gardener of the demo finds nothing more, or the owner stopped it meanwhile.
const answer = (id: string) =>
  change((old) => {
    const value = old.garden!.looks.find((l) => l.id === id);
    if (value?.state.kind !== "working") return old;
    const at = ago(0);
    const agent = old.agents.find((a) => a.launchId === id);
    if (agent?.stage === "Stopped")
      return withLook(old, id, {
        state: {
          ...{ kind: "stopped", at },
          reason:
            "The agent was stopped, or its tool has no record that it finished.",
        },
      });
    const next: Snapshot = {
      ...old,
      agents: old.agents.map((a) =>
        a === agent
          ? { ...a, status: "done", stage: "Done", updatedAt: at }
          : a,
      ),
      assignments: old.assignments!.map((a) =>
        a.requestId === id ? { ...a, ended: true } : a,
      ),
      garden: {
        ...old.garden!,
        cleanups: old.garden!.cleanups.filter(
          (c) => c.projectId !== value.projectId,
        ),
      },
    };
    return withLook(next, id, {
      read: value.pulls[0]?.mergedAt ?? at,
      state: { kind: "empty", at },
    });
  });

function look(projectId: string) {
  const project = projectOf(projectId);
  const data = read();
  if (!hasCode(project)) refuse(409, noCode);
  const holds = gardenHolds(project, data);
  if (holds) refuse(409, holds);
  const {
    id: botId,
    instructions,
    settings,
  } = gardenerOf(data.bots, project.sourceId) ?? refuse(409, noGardener);
  const last = gardenOf(projectId, data).look;
  const id = crypto.randomUUID();
  const value: GardenLook = {
    ...{ id, projectId, createdAt: ago(0) },
    pulls: mergedSince(projectId, last?.read),
    ...{ from: last?.commit, commit: commitId("a0c3") },
    state: { kind: "working" },
  };
  change((old) => {
    const next = startAgent(old, {
      ...{ requestId: id, projectId, profile: "cleanup-finder" },
      ...{ ...settings, bot: { id: botId, instructions } },
      ...{ instructions: "", prompt: "" },
    });
    const garden = next.garden!;
    const others = garden.looks.filter((l) => l.projectId !== projectId);
    return { ...next, garden: { ...garden, looks: [value, ...others] } };
  });
  setTimeout(answer, 4000, id);
}

// What the server refuses.
function check(request: Exclude<GardenRequest, { type: "look" }>) {
  switch (request.type) {
    case "starts": {
      const project = projectOf(request.projectId);
      if (request.after !== null && !hasCode(project)) refuse(409, noCode);
      return;
    }
    case "change": {
      const { rule, state } = known(request.id);
      const titles = read().tasks.flatMap((t) =>
        tasksOf(t.id).private ? [hiddenTitle(t.id, t.title)] : [],
      );
      const leak =
        leakIn(request.what, titles) ?? leakIn(request.rule ?? "", titles);
      if (leak)
        refuse(
          400,
          `The cleanup has ${leak}. Everybody who can read the repository would see it, so leave it out.`,
        );
      if (request.rule !== undefined && !rule)
        refuse(400, "This cleanup has no rule to change.");
      if (state.kind !== "proposed") refuse(409, gone);
      return;
    }
    case "refuse": {
      const { look, projectId, refused, state } = known(request.id);
      if (request.refused)
        return state.kind === "proposed" ? undefined : refuse(409, gone);
      if (!refused || state.kind !== "closed") refuse(409, gone);
      if (gardenOf(projectId, read()).look?.id !== look)
        refuse(409, "A newer look started, so this cleanup stays refused.");
      return;
    }
    case "close": {
      const { agents, garden } = read();
      const value =
        garden!.looks.find((l) => l.id === request.id) ?? refuse(404, gone);
      if (["proposed", "empty"].includes(value.state.kind))
        refuse(409, "This look is over already. Refresh the page.");
      if (
        value.state.kind === "working" &&
        agents.some((a) => a.launchId === value.id && a.status === "running")
      )
        refuse(409, "Its agent still works. Stop that agent first.");
      return;
    }
    case "reopen":
    case "leave": {
      const value = known(request.id);
      if (value.state.kind !== "applied") return refuse(409, gone);
      const { agents, workflows } = read();
      const { launch } = value.state;
      const run = workflows!.runs.find((r) => r.id === launch);
      const agent = agents.find((a) => a.launchId === launch);
      if (agent?.status === "running" || run?.state.kind === "waiting")
        refuse(409, "An agent still does this cleanup.");
      const number = run?.pull?.number ?? agent?.prNumber;
      if (number) refuse(409, `#${number} has this cleanup already.`);
    }
  }
}

// Nobody can resume the workflow of a cleanup that the owner took back.
const withoutRun = (
  data: Snapshot,
  { id, type }: GardenRequest & { id: string },
) => {
  const state = data.garden!.cleanups.find((c) => c.id === id)?.state;
  return (type === "reopen" || type === "leave") && state?.kind === "applied"
    ? withRun(data, state.launch, (run) => ({ ...run, dismissed: true }))
    : data;
};

export function checkClean({ lessons }: ApprovedLaunch) {
  const problem = applyProblem(asCleanupLesson(known(lessons!)));
  if (problem) refuse(409, problem);
}

// An agent does the accepted cleanup, then opens its pull request.
export function applyClean(launch: ApprovedLaunch) {
  const { title } = known(launch.lessons!);
  change((old) => ({
    ...old,
    garden: {
      ...old.garden!,
      cleanups: old.garden!.cleanups.map((c) =>
        c.id === launch.lessons
          ? {
              ...c,
              state: { kind: "applied", at: ago(0), launch: launch.requestId },
            }
          : c,
      ),
    },
  }));
  setTimeout(openPull, 4000, launch, {
    // Each cleanup has its own.
    number:
      100 + read().garden!.cleanups.findIndex((c) => c.id === launch.lessons),
    ...{ title, headRefOid: commitId("ab94") },
  });
}

// What the overview shows of the projects in Ducky.
export function shownGarden(projects: { id: string }[]): ShownGarden {
  const { cleanups, looks, starts } = read().garden!;
  const isShown = (item: { projectId: string }) =>
    projects.some((p) => p.id === item.projectId);
  return {
    looks: looks.filter(isShown),
    cleanups: cleanups.filter(isShown),
    starts: starts.filter(isShown),
  };
}

const nothing: OpenWork = { work: [], unread: 0 };

export const garden: Route[] = [
  {
    method: "GET",
    path: "/api/garden",
    answer({ query }) {
      const { id } = projectOf(query.get("project")!);
      return id === plants.id ? openWork : nothing;
    },
  },
  {
    method: "POST",
    path: "/api/garden",
    answer({ value }: Call<GardenRequest>) {
      if (value.type === "look") return look(value.projectId);
      check(value);
      change((old) =>
        withGarden("id" in value ? withoutRun(old, value) : old, value),
      );
    },
  },
];
