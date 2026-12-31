// How long a step works, and what is usual for it. The server, the page and the demo share
// these rules.
import { bugTestUses } from "./bug-tests.ts";
import { chatJobs } from "./chat.ts";
import { agentIdOf } from "./launches.ts";
import { type Agent } from "./schema/agents.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type UsualTime, type Working } from "./schema/step-times.ts";
import { type Run } from "./schema/workflows.ts";
import { talkJob } from "./talks.ts";

// Conversations are no step of the work, and a test on known bugs is no work at all.
export const noWork: ProfileId[] = [...chatJobs, talkJob, ...bugTestUses];

export const mostSteps = 50;
export const leastSteps = 20;
export const lateTimes = 2;
export const lateAfter = 10 * 60_000;

// From the 10% shortest to the 10% longest, both left out. `lengths` has the latest first.
export function usualOf(lengths: number[]): UsualTime | undefined {
  const sorted = lengths.slice(0, mostSteps).sort((a, b) => a - b);
  const { length } = sorted;
  if (length < leastSteps) return;
  const cut = Math.floor(length * 0.1);
  return { from: sorted[cut], to: sorted[length - 1 - cut] };
}

export const isLate = (ms: number, usual?: UsualTime) =>
  !!usual && ms > usual.to * lateTimes && ms > lateAfter;

const goesOn = ({ profile }: Assignment) => profile === "block-fixer";

// A step is a chain of launches: an agent ends its turn to ask, and the answer is a new
// launch of the same agent. The first one says what the step is.
export function chainsOf(assignments: Assignment[]): Assignment[][] {
  const known = assignments.filter(
    (a) => a.status !== "failed" && agentIdOf(a),
  );
  return [...Map.groupBy(known, agentIdOf).values()].flatMap((own) => {
    const chains: Assignment[][] = [];
    // The store gives the latest first.
    for (const launch of own.sort(
      (a, b) =>
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        Number(goesOn(a)) - Number(goesOn(b)),
    ))
      if (!goesOn(launch)) chains.push([launch]);
      else chains.at(-1)?.push(launch);
    return chains;
  });
}

// The steps that an agent works on now, or whose agent waits inside its turn.
export function workingIn({
  agents,
  chains,
  errors,
  runs,
  isEnded,
  askedOf,
  usualFor,
}: {
  agents: Agent[];
  // From `chainsOf`.
  chains: Assignment[][];
  errors: Snapshot["errors"];
  runs: Pick<Run, "id" | "taskId">[];
  isEnded: (id: string) => boolean;
  // `openSince` is when the question that still waits began.
  askedOf: (chain: Assignment[]) => { asked: number; openSince?: string };
  usualFor: (first: Assignment) => UsualTime | undefined;
}): Working[] {
  // The last chain of each agent, because a later one takes the place of the others.
  const lasts = new Map(chains.map((chain) => [agentIdOf(chain[0]), chain]));
  const known = new Map(runs.map((run) => [run.id, run]));
  return agents.flatMap((agent): Working[] => {
    const { asksInTask, id, orchestrator, status, updatedAt } = agent;
    const waits = status === "waiting";
    // Nobody knows if an agent still works when its tool does not answer.
    if ((!waits && status !== "running") || errors[orchestrator]) return [];
    const chain = lasts.get(id);
    const last = chain?.at(-1);
    if (!chain || last?.status !== "started") return [];
    const [first] = chain;
    if (noWork.includes(first.profile) || isEnded(last.requestId)) return [];
    // The task says who answers.
    if (waits && asksInTask) return [];
    const { asked, openSince } = askedOf(chain);
    const run = known.get(first.workflow ?? first.requestId);
    return [
      {
        // A message about the findings names only its workflow.
        ...{ id: first.requestId, taskId: first.taskId ?? run?.taskId },
        ...{ botId: first.botId, runId: run?.id },
        ...{ use: first.profile, startedAt: first.createdAt, asked },
        waitsSince: waits
          ? new Date(openSince ?? updatedAt).toISOString()
          : undefined,
        usual: usualFor(first),
      },
    ];
  });
}
