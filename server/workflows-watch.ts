import { lastCheck } from "../shared/final.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { handlesConflicts } from "../shared/workflows-conflicts.ts";
import { isSpent, mergeOf } from "./final.ts";
import { unsentIn } from "./local.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Conflicts } from "./workflows-conflicts.ts";
import { type Final } from "./workflows-final.ts";
import { type Here } from "./workflows-here.ts";
import { type Pulls } from "./workflows-pulls.ts";
import { endTask } from "./workflows-states.ts";
import { type Pull } from "./workflows-types.ts";
import { rootOfWork } from "./located.ts";
import { why } from "./refreshes.ts";
import { showRuns } from "./shown-runs.ts";
import { nameIn } from "./elsewhere.ts";

// The workflows that ended, and those that wait until something changes.
export function createWatch(
  services: Services,
  stores: Stores,
  // What the pages share.
  {
    branchesFor,
    endHere,
    fixesOf,
    settleMerged,
  }: Pick<Pulls, "branchesFor"> &
    Pick<Here, "endHere"> &
    Pick<Conflicts, "fixesOf"> &
    Pick<Final, "settleMerged">,
) {
  const { projects, workflows } = stores;

  // A pull request that ended needs nobody, and neither does its workflow.
  async function retire(run: Run, lookHere: ReturnType<Here["lookingHere"]>) {
    const { id, checks, pull, projectId, state } = run;
    const project = projects.list().find((p) => p.id === projectId);
    if (!project) return;
    if (run.next.local?.stays) {
      if ((await lookHere(run))?.merged) endHere(run, "branch");
      return;
    }
    // The owner can have opened it since the workflow stopped.
    const names = pull
      ? []
      : await branchesFor(run, rootOfWork(projects, project, id));
    // Nobody can tell which of them has its work.
    if (names.length > 1) return;
    const item = pull?.number ?? names[0];
    const found = await services
      .readOutcomes(project.repository, [item])
      .get(item)!;
    if (!found.length) return;
    const is = (state: Pull["state"]) => found.some((p) => p.state === state);
    if (is("MERGED") && !is("OPEN") && checks && pull) {
      const { head } = await services.readMergeFacts(
        project.repository,
        pull.number,
      );
      const event = mergeOf(run, head);
      if (event) return settleMerged(run, event);
    }
    if (is("MERGED") && !is("OPEN")) endTask(stores, run);
    if (is("OPEN")) workflows.markClosed(id, false);
    else if (is("MERGED") || state.kind === "ready") workflows.dismiss(id);
    else workflows.markClosed(id, true);
  }

  // The ready workflows whose pull request has conflicts, or a commit that was not
  // checked, in the answer that the pages share. So the others ask the code service for
  // nothing.
  async function woken(runs: Run[], lookHere: ReturnType<Here["lookingHere"]>) {
    // Another review of the task can find more after the others.
    const more = runs.filter(
      (run) =>
        run.next.local &&
        run.state.kind === "ready" &&
        unsentIn(run, stores.local.findings(run.id)).length,
    );
    const awake = new Set(more.map(({ id }) => id));
    // The default branch has the work, or somebody committed since.
    const finished = runs.filter(
      (run) => run.next.local?.stays && run.state.kind === "ready",
    );
    await Promise.all(
      finished.map(async (run) => {
        const found = await lookHere(run).catch(() => undefined);
        if (
          found?.merged ||
          (found && found.pull.head !== run.local!.end?.commit)
        )
          awake.add(run.id);
      }),
    );
    // Without this answer, the other tasks stay ready. The page says what failed.
    for (const id of await outdated(runs).catch(() => [])) awake.add(id);
    return awake;
  }

  async function outdated(runs: Run[]) {
    const watched = runs.filter(
      ({ next, state }) =>
        state.kind === "ready" &&
        !next.local?.stays &&
        (next.conflicts || next.final),
    );
    if (!watched.length) return [];
    // Only these pull requests. A read that fails leaves its run asleep.
    const prs = (
      await Promise.all(
        watched.map(({ projectId, pull }) => {
          const project = projects.list().find((p) => p.id === projectId);
          if (!project || !pull) return;
          const { repository } = project;
          return why.run({ kind: "decision", projectId }, () =>
            services.readOpenPR(repository, pull.number).catch(() => undefined),
          );
        }),
      )
    ).filter((pr) => !!pr);
    const data = {
      projects: projects.list(),
      plans: { paused: stores.plans.paused(), list: [] },
      workflows: {
        saved: workflows.list(),
        runs: await showRuns(
          stores,
          watched,
          watched.flatMap((run) => projects.launchesOfRun(run)),
          (id) => nameIn(services, id),
        ),
      },
    };
    const stuck = prs.filter(
      (pr) => pr.conflicts && !pr.conflictsUnsure && handlesConflicts(pr, data),
    );
    const urls = new Set(stuck.map((pr) => pr.url.toLowerCase()));
    const heads = new Map(
      prs.map((pr) => [pr.url.toLowerCase(), pr.headRefOid]),
    );
    const needsCheck = (run: Run) => {
      const head = heads.get(run.pull?.url.toLowerCase() ?? "");
      const last = lastCheck(run);
      return !!run.next.final && !!head && head !== last?.head && !isSpent(run);
    };
    return watched
      .filter(
        (run) =>
          (run.next.conflicts && urls.has(run.pull?.url.toLowerCase() ?? "")) ||
          needsCheck(run) ||
          // A crash can come between a start and what the run says about it.
          fixesOf(run).length > (run.settled ?? 0),
      )
      .map(({ id }) => id);
  }
  return { retire, woken };
}
