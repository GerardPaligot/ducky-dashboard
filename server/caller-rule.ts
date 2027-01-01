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
  | "terminal"
>;

// A start without a project, which Ducky saves with less. Its tool and its computer are not
// known, so it can be the one of every agent.
type GlobalStart = { agentId: string | null; askedAt: string | null };

// What is known about who asks.
export type Asked = {
  // Undefined when it does not say it in the right form.
  signs?: Signs;
  // Where the command runs. Undefined for this Mac.
  computer?: ComputerId;
  // What Ducky started, and not an agent of the owner that got a task.
  starts: Start[];
  launches: Launch[];
  globals: GlobalStart[];
  // Who started the agents that Ducky did not start, and those before them.
  parents: string[];
  // Some of these could not be read.
  unread: boolean;
  now: number;
};

const hour = 3_600_000;
// How long the agent of a terminal counts, whose end Ducky cannot see.
const terminalTime = 7 * 24 * hour;
// A parent does not change, apart from an agent that somebody detaches.
const parentTime = 60_000;
const mostParents = 10;

// An ID that already has the name of a computer is not one of an agent tool.
const callersOn = ({ agents }: Signs, computer?: ComputerId) => ({
  agents: agents
    .filter(({ id }) => !computerOf(id))
    .map(({ id, tool }): Caller => ({ tool, id: agentOn(computer, id) })),
  isStrange: agents.some(({ id }) => computerOf(id)),
});

// Of the last of these agents that Ducky started, because a bot cannot change its farthest
// parent.
const startOf = (starts: Start[], ids: string[]) =>
  ids
    .toReversed()
    .flatMap((id) => starts.find(({ agentId }) => agentId === id) ?? [])
    .at(0);

// Ducky does not know the ID of this bot yet, so it can be the one that asks.
const isStarting = (launch: Launch, computer: Asked["computer"], now: number) =>
  !launch.agentId &&
  !launch.existingAgentId &&
  launch.computer === computer &&
  ["pending", "uncertain"].includes(launch.status) &&
  now - Date.parse(launch.createdAt) < hour;

const isGlobalStarting = (
  { agentId, askedAt }: GlobalStart,
  now: number,
  within: number,
) => !agentId && !!askedAt && now - Date.parse(askedAt) < within;

// The tool opened a terminal for this bot, in place of a chat. No ID leads to it.
const isInTerminal = (
  launch: Launch,
  computer: Asked["computer"],
  now: number,
) =>
  !!launch.terminal &&
  launch.computer === computer &&
  now - Date.parse(launch.createdAt) < terminalTime;

export function verdictOf({
  computer,
  globals,
  launches,
  now,
  parents,
  signs,
  starts,
  unread,
}: Asked): Verdict {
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
  const { terminal } = signs;
  const tools = [...agents.map(({ tool }) => tool), terminal];
  const isMaybeBot =
    launches.some(
      (launch) =>
        tools.includes(launch.orchestrator) &&
        (isStarting(launch, computer, now) ||
          (!!terminal && isInTerminal(launch, computer, now))),
    ) ||
    globals.some((start) =>
      terminal
        ? isGlobalStarting(start, now, terminalTime)
        : agents.length > 0 && isGlobalStarting(start, now, hour),
    );
  return { kind: isMaybeBot ? "unclear" : "pass" };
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
  // One change asks twice, and each question starts a program.
  const read = new Map<string, { parent?: string; at: number }>();

  async function parentOf({ id, tool }: Caller) {
    const now = Date.now();
    for (const [key, { at }] of read)
      if (now - at >= parentTime) read.delete(key);
    const key = tool + ":" + id;
    const known = read.get(key);
    if (known) return known.parent;
    const parent = await services.orchestrators
      .find((o) => o.id === tool)
      ?.parentOf?.(id);
    read.set(key, { parent, at: now });
    return parent;
  }

  async function parentsOf(agents: Caller[], starts: Start[]) {
    const left = [...agents];
    const known = new Set(left.map(({ id }) => id));
    const parents: string[] = [];
    let asked = 0;
    // The list also gives what is added to it meanwhile.
    for (const { id, tool } of left) {
      const isKnownTool = services.orchestrators.some((o) => o.id === tool);
      if (!isKnownTool || asked++ === mostParents)
        return { parents, unread: true };
      let parent: string | undefined;
      try {
        parent = await parentOf({ id, tool });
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

  // One of a project is in both lists, and its launch says more.
  function openStarts() {
    const launches = projects.allAssignments();
    const known = new Set(launches.map((l) => l.requestId));
    const globals = projects
      .globalRuns()
      .filter(({ requestId }) => !known.has(requestId));
    return { launches, globals };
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
      ...{ signs, computer, starts, now: Date.now() },
      ...openStarts(),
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
