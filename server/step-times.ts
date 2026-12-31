// How long each step at work takes, for the overview. The history of the steps stays here:
// the page gets only the limits of their usual time.
import { chainsOf, usualOf, workingIn } from "../shared/step-times.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type StepTimes, type UsualTime } from "../shared/schema/step-times.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { noWork } from "./results-findings.ts";
import { type Stores } from "./storage/index.ts";

export function showTimes(
  { results, workflows }: Pick<Stores, "results" | "workflows">,
  {
    agents,
    assignments,
    errors,
    runs,
  }: {
    agents: Agent[];
    assignments: Assignment[];
    errors: Snapshot["errors"];
    runs: Run[];
  },
  now: number,
): StepTimes {
  const ends = results.ends();
  const questions = Map.groupBy(results.questions(), (q) => q.requestId);
  const chains = chainsOf(assignments);
  const endOf = ({ requestId }: Assignment) => {
    const end = ends.get(requestId);
    return end && Date.parse(end.at);
  };

  function askedOf(chain: Assignment[]) {
    let asked = 0;
    for (const [i, launch] of chain.entries()) {
      const next = chain.at(i + 1);
      const end = endOf(launch);
      const goesOn = next && Date.parse(next.createdAt);
      // Also for a question that was never closed.
      const stop = Math.min(end ?? now, goesOn ?? now, now);
      for (const { since, until } of questions.get(launch.requestId) ?? [])
        asked += Math.max(
          0,
          Math.min(until ? Date.parse(until) : stop, stop) - Date.parse(since),
        );
      // Without an end, somebody answered at once.
      if (end !== undefined && goesOn !== undefined)
        asked += Math.max(0, goesOn - end);
    }
    const open = questions
      .get(chain.at(-1)!.requestId)
      ?.findLast((q) => !q.until);
    return { asked, openSince: open?.since };
  }

  const known = new Map<string, UsualTime | undefined>();
  function usualFor({ profile, projectId }: Assignment) {
    const key = projectId + " " + profile;
    if (!known.has(key))
      known.set(
        key,
        usualOf(
          chains
            .flatMap((chain) => {
              const [first] = chain;
              const last = chain.at(-1)!;
              return first.projectId === projectId &&
                first.profile === profile &&
                ends.get(last.requestId)?.outcome === "finished"
                ? [{ chain, end: endOf(last)! }]
                : [];
            })
            .sort((a, b) => b.end - a.end)
            .map(({ chain, end }) =>
              Math.max(
                0,
                end - Date.parse(chain[0].createdAt) - askedOf(chain).asked,
              ),
            ),
        ),
      );
    return known.get(key);
  }

  const moves = new Map(workflows.lastMoves().map((m) => [m.runId, m]));
  return {
    working: workingIn({
      ...{ agents, assignments, errors, askedOf, usualFor, skips: noWork },
      runIds: new Set(runs.map((run) => run.id)),
      // One that failed or was stopped can go on.
      isEnded: (id) => ends.get(id)?.outcome === "finished",
    }),
    waits: runs.flatMap(({ id, state }): StepTimes["waits"] => {
      const move = moves.get(id);
      if (!move || move.kind === "over") return [];
      const { at: since, kind } = move;
      if (kind !== "none") return [{ runId: id, for: kind, since }];
      // Only the note says that it waits for the code of another task.
      return state.kind === "waiting" && state.step === "update" && state.note
        ? [{ runId: id, for: "task", since }]
        : [];
    }),
  };
}
