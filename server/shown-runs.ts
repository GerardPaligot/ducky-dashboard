// The workflows as a page shows them.
import { setImmediate } from "node:timers/promises";
import { countFindings, countSent } from "../shared/local.ts";
import { type ComputerId } from "../shared/places.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type ShownRun, type Run } from "../shared/schema/workflows.ts";
import { showRun } from "../shared/workflows-runs.ts";
import { countsOf } from "./proofs.ts";
import { rowsOf } from "./reports.ts";
import { type Stores } from "./storage/index.ts";

// After so many items of a long loop, another request can be answered.
const batch = 25;

export async function breathe(done: number) {
  if (done % batch === batch - 1) await setImmediate();
}

const isCorrecting = ({ dismissed, local, state }: Run) =>
  !dismissed &&
  !!local?.sends?.length &&
  state.kind === "waiting" &&
  (state.step === "review" || state.step === "fix");

export async function showRuns(
  { local, projects }: Pick<Stores, "local" | "projects">,
  runs: Run[],
  assignments: Assignment[],
  nameOf: (computer: ComputerId) => string,
): Promise<ShownRun[]> {
  const counts = local.counts();
  const reports = local.reportHeads();
  const lists = local.proofHeads();
  // Each workflow asks for its launches, also a finished one, so they are read once.
  const launches = new Map(assignments.map((a) => [a.requestId, a]));
  const assignment = (id: string) =>
    launches.get(id) ?? projects.assignment(id);
  // Only some workflows need it, and it reads every message.
  let last: ReturnType<typeof projects.lastPublications> | undefined;
  const known = {
    projects: {
      ...projects,
      assignment,
      lastPublications: () => (last ??= projects.lastPublications()),
    },
  };
  const shown: ShownRun[] = [];
  for (const [i, run] of runs.entries()) {
    const own = reports.get(run.id) ?? [];
    const rows = run.dismissed && !own.length ? [] : rowsOf(known, run, own);
    const { computer } = assignment(run.id) ?? {};
    shown.push({
      ...showRun(
        run,
        (id) => !!assignment(id),
        counts.get(run.id) ?? countFindings([]),
        rows,
        countsOf(run, own, lists.get(run.id), rows.length > 0),
        isCorrecting(run)
          ? countSent(run.local, local.findings(run.id))
          : undefined,
      ),
      ...(computer && { on: nameOf(computer) }),
    });
    await breathe(i);
  }
  return shown;
}
