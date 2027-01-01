import { jobsOf } from "../shared/bug-tests.ts";
import { completionLaunches } from "../shared/completions.ts";
import { undecided } from "./decisions.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";

// The tools that its workflows and its open designs use, also for what the owner
// started on their pull requests. While something is planned, also those of its other
// launches, because a planned start waits until Ducky knows that nobody works there.
export function createToolsOf(stores: Stores) {
  const { ownBots, plans, projects, roadmaps, splits, workflows } = stores;
  return (projectId: string) => {
    const live = workflows
      .runs()
      .filter((run) => !run.dismissed && run.state.kind !== "stopped");
    const pulls = new Set(live.flatMap((run) => run.pull?.number ?? []));
    const steps = live
      .filter((run) => run.projectId === projectId)
      .flatMap(({ id, next: { review, fix, final, conflicts } }) => [
        ...[projects.assignment(id), ...(review ?? []), fix, conflicts],
        ...[final?.check, final?.author, final?.findings, final?.ci],
      ]);
    const planned = !!createStarts({ ownBots, plans, roadmaps, splits }).list()
      .length;
    const launches =
      pulls.size || planned
        ? projects
            .allAssignments()
            .filter(
              (a) =>
                a.projectId === projectId &&
                (pulls.has(a.prNumber!) || (planned && !a.ended)),
            )
        : [];
    const learners = stores.lessons
      .list()
      .filter((l) => l.projectId === projectId && l.state.kind === "working")
      .map((l) => projects.assignment(l.id));
    const gardeners = stores.garden.looks
      .list()
      .filter((l) => l.projectId === projectId && l.state.kind === "working")
      .map((l) => projects.assignment(l.id));
    const choosers = ownBots.questions
      .open()
      .filter((q) => q.projectId === projectId && q.state.kind === "working")
      .map((q) => projects.assignment(q.id));
    const guides = [
      ...stores.compass.proposals.list(),
      ...stores.compass.tests.list(),
    ]
      .filter((c) => c.projectId === projectId)
      .flatMap(({ id, state }) =>
        state.kind === "working" || state.kind === "writing"
          ? [id]
          : state.kind === "testing"
            ? [state.launch]
            : [],
      )
      .map((id) => projects.assignment(id));
    const testers = stores.bugTests
      .running()
      .filter((test) => test.projectId === projectId)
      .flatMap((test) => jobsOf(test))
      .filter((job) => job.state === "working")
      .map((job) => projects.assignment(job.id));
    const enders = stores.completions
      .open()
      .filter((c) => c.projectId === projectId && c.events.length > 0)
      .flatMap((c) => [c.id, ...completionLaunches(c)])
      .map((id) => projects.assignment(id))
      .filter((a) => a && !a.ended);
    const designers = undecided(stores)
      .filter((design) => design.projectId === projectId)
      .flatMap(({ id, opinions = [] }) => [id, ...opinions.map((o) => o.id)])
      .map((id) => projects.assignment(id));
    return new Set(
      [
        ...steps,
        ...launches,
        ...designers,
        ...enders,
        ...learners,
        ...gardeners,
        ...choosers,
        ...guides,
        ...testers,
      ].flatMap((step) => step?.orchestrator ?? []),
    );
  };
}
