import { type Work } from "./launches.ts";
import { type Assignment } from "./schema/launch.ts";

export const url = "https://github.com/example/app/pull/7";
export const pull = { url, number: 7 };
const app = "00000000-0000-4000-8000-000000000002";

// An agent ended 30 seconds ago, so the code service can still show its work late.
export function justEnded(more: Partial<Assignment> = {}) {
  const end = Date.now() - 30_000;
  const launch: Assignment = {
    ...{
      ...{ requestId: "00000000-0000-4000-8000-000000000001", projectId: app },
      orchestrator: "paseo",
    },
    ...{ profile: "conflict-fixer", provider: "codex", prNumber: 7 },
    ...{ instructions: "", status: "started", agentId: "agent" },
    ...{ createdAt: new Date(end - 600_000).toISOString(), ...more },
  } as Assignment;
  const work: Work = {
    agents: [
      { id: "agent", status: "done", updatedAt: new Date(end).toISOString() },
    ],
    assignments: [launch],
    projects: [{ id: app, repository: "example/app" }],
    errors: {},
  };
  // The end of its turn, and of an earlier one.
  const [shown, other] = [end, end - 1000].map((t) =>
    new Date(t).toISOString(),
  );
  return { launch, work, end, shown, other };
}
