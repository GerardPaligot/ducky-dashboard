import { jobsOf } from "../shared/bug-tests.ts";
import { completionLaunches } from "../shared/completions.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { undecided } from "./decisions.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";

// The tools that its workflows and its open designs use, also for what the owner
// started on their pull requests. While something is planned, also those of its other
// launches, because a planned start waits until Ducky knows that nobody works there.
// It reads all projects once, and gives the tools of each one.
export function toolsByProject(stores: Stores) {
  const { ownBots, plans, projects, roadmaps, splits, workflows } = stores;
  const live = workflows
    .open()
    .filter((run) => !run.dismissed && run.state.kind !== "stopped");
  const pulls = new Set(live.flatMap((run) => run.pull?.number ?? []));
  const planned = !!createStarts({ ownBots, plans, roadmaps, splits }).list()
    .length;
  const found = new Map<string, Set<OrchestratorId>>();
  const add = (projectId: string, step?: { orchestrator: OrchestratorId }) => {
    const tools = found.get(projectId) ?? new Set();
    found.set(projectId, step ? tools.add(step.orchestrator) : tools);
  };
  const addLaunch = (launch?: Assignment) => {
    if (launch) add(launch.projectId, launch);
  };
  const launch = (id: string) => addLaunch(projects.assignment(id));
  for (const { id, projectId, next } of live) {
    const { review, fix, final, conflicts } = next;
    launch(id);
    for (const step of [
      ...[...(review ?? []), fix, conflicts],
      ...[final?.check, final?.author, final?.findings, final?.ci],
    ])
      add(projectId, step);
  }
  if (pulls.size || planned)
    projects.launchesAbout([...pulls], planned).forEach(addLaunch);
  const working = [
    ...stores.lessons.list(),
    ...stores.garden.looks.list(),
    ...ownBots.questions.open(),
  ].filter((one) => one.state.kind === "working");
  for (const { id } of working) launch(id);
  for (const { id, state } of [
    ...stores.compass.proposals.list(),
    ...stores.compass.tests.list(),
  ])
    if (state.kind === "working" || state.kind === "writing") launch(id);
    else if (state.kind === "testing") launch(state.launch);
  for (const test of stores.bugTests.running())
    for (const job of jobsOf(test)) if (job.state === "working") launch(job.id);
  for (const c of stores.completions.open())
    if (c.events.length > 0)
      for (const id of [c.id, ...completionLaunches(c)]) {
        const record = projects.assignment(id);
        if (record && !record.ended) addLaunch(record);
      }
  for (const { id, opinions = [] } of undecided(stores))
    for (const one of [id, ...opinions.map((o) => o.id)]) launch(one);
  return (projectId: string): ReadonlySet<OrchestratorId> =>
    found.get(projectId) ?? new Set();
}
