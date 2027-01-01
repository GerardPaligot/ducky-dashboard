// The one place that decides if a bot runs the command. `access.ts` asks it about each request
// that is for the owner. It stops mistakes and the easy way. It is not a wall.
import { type IncomingHttpHeaders } from "node:http";
import {
  actionHeader,
  callerHeader,
  cannotTell,
  forOwner,
  readAction,
  readCaller,
  type Caller,
  type Signs,
} from "../shared/caller.ts";
import { versionHeader } from "../shared/command-version.ts";
import { agentOn, computerOf, type ComputerId } from "../shared/places.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Context } from "./context.ts";
import { refuse, type Answer } from "./route.ts";

export type Verdict =
  | { kind: "pass" }
  | { kind: "old" }
  | { kind: "unclear" }
  | { kind: "bot"; agentId: string; launch: string };

type Start = { requestId: string; agentId: string | null };
type Launch = Pick<
  Assignment,
  | "agentId"
  | "computer"
  | "createdAt"
  | "existingAgentId"
  | "orchestrator"
  | "status"
>;

// What is known about who asks.
export type Asked = {
  // The request comes from the command.
  isCommand: boolean;
  // Undefined when it does not say it in the right form.
  signs?: Signs;
  // Where the command runs. Undefined for this Mac.
  computer?: ComputerId;
  // What Ducky started, and not an agent of the owner that got a task.
  starts: Start[];
  launches: Launch[];
  // Who started the agents that Ducky did not start, and those before them.
  parents: string[];
  // Some of these could not be read.
  unread: boolean;
  now: number;
};

const hour = 3_600_000;
const mostParents = 10;

// An ID that already has the name of a computer is not one of an agent tool.
const callersOn = ({ agents }: Signs, computer?: ComputerId) => ({
  agents: agents
    .filter(({ id }) => !computerOf(id))
    .map(({ id, tool }): Caller => ({ tool, id: agentOn(computer, id) })),
  isStrange: agents.some(({ id }) => computerOf(id)),
});

const startOf = (starts: Start[], ids: string[]) =>
  starts.find(({ agentId }) => agentId !== null && ids.includes(agentId));

// Ducky does not know the ID of this bot yet, so it can be the one that asks.
const isStarting = (launch: Launch, computer: Asked["computer"], now: number) =>
  !launch.agentId &&
  !launch.existingAgentId &&
  launch.computer === computer &&
  ["pending", "uncertain"].includes(launch.status) &&
  now - Date.parse(launch.createdAt) < hour;

export function verdictOf({
  computer,
  isCommand,
  launches,
  now,
  parents,
  signs,
  starts,
  unread,
}: Asked): Verdict {
  if (!isCommand) return { kind: "pass" };
  if (!signs) return { kind: "old" };
  const { agents, isStrange } = callersOn(signs, computer);
  const start =
    startOf(
      starts,
      agents.map(({ id }) => id),
    ) ?? startOf(starts, parents);
  if (start)
    return { kind: "bot", agentId: start.agentId!, launch: start.requestId };
  if (signs.unclear || isStrange || unread) return { kind: "unclear" };
  return launches.some(
    (launch) =>
      isStarting(launch, computer, now) &&
      agents.some(({ tool }) => tool === launch.orchestrator),
  )
    ? { kind: "unclear" }
    : { kind: "pass" };
}

type Around = Pick<
  Context,
  "changed" | "projects" | "refusals" | "services" | "workflows"
>;

export function createCallerRule({
  changed,
  projects,
  refusals,
  services,
  workflows,
}: Around) {
  async function parentsOf(agents: Caller[], starts: Start[]) {
    const left = [...agents];
    const known = new Set(left.map(({ id }) => id));
    const parents: string[] = [];
    let asked = 0;
    // The list also gives what is added to it meanwhile.
    for (const { id, tool } of left) {
      const orchestrator = services.orchestrators.find((o) => o.id === tool);
      if (!orchestrator || asked++ === mostParents)
        return { parents, unread: true };
      let parent: string | undefined;
      try {
        parent = await orchestrator.parentOf?.(id);
      } catch {
        return { parents, unread: true };
      }
      if (!parent || known.has(parent)) continue;
      known.add(parent);
      parents.push(parent);
      if (startOf(starts, [parent])) break;
      left.push({ tool, id: parent });
    }
    return { parents, unread: false };
  }

  function save(
    { agentId, launch }: { agentId: string; launch: string },
    action: string,
  ) {
    const record = projects.assignment(launch);
    if (!record) return;
    const run = workflows.run(record.workflow ?? record.requestId);
    refusals.save({
      ...{ agentId, action, launch, projectId: record.projectId },
      taskId: record.taskId ?? run?.taskId,
    });
    changed({ kind: "ducky" });
  }

  return async (
    headers: IncomingHttpHeaders,
    computer?: ComputerId,
  ): Promise<Answer | undefined> => {
    const given = (name: string) => headers[name.toLowerCase()];
    // The page asks often, and nothing has to be read for it.
    if (given(versionHeader) === undefined) return;
    const signs = readCaller(given(callerHeader));
    const starts = projects.starts();
    const { agents } = callersOn(
      signs ?? { agents: [], unclear: false },
      computer,
    );
    const isKnown = startOf(
      starts,
      agents.map(({ id }) => id),
    );
    const verdict = verdictOf({
      ...{ isCommand: true, signs, computer, starts, now: Date.now() },
      launches: projects.allAssignments(),
      ...(isKnown
        ? { parents: [], unread: false }
        : await parentsOf(agents, starts)),
    });
    switch (verdict.kind) {
      case "pass":
        return;
      case "old":
        return refuse(
          403,
          "This command is older than Ducky. Run npm run setup in the folder of Ducky.",
        );
      case "unclear":
        return refuse(403, cannotTell);
      case "bot":
        try {
          save(verdict, readAction(given(actionHeader)));
        } catch {
          // It is refused in any case.
          services.failures?.note("Ducky could not save a refused command.");
        }
        return refuse(403, forOwner);
    }
  };
}
