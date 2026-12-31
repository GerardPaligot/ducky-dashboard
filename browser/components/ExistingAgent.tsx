import { useKept } from "../lib/forms.ts";
import { useQuery } from "@tanstack/react-query";
import { authorReasons } from "../../shared/launch.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { authorOffer } from "../../shared/schema/conflicts.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { read } from "../lib/connection.ts";
import { reusableAgents } from "../../shared/state/work.ts";
import { AgentAccount } from "./Accounts.tsx";
import { type Draft } from "./AgentActions.tsx";
import { useBotOf } from "./BotTag.tsx";
import { type Card } from "./Cards.tsx";
import { ToolLogo } from "./ToolLogo.tsx";

// The agent that gets the work instead of a new one.
export function useExistingAgent({
  project,
  data,
  draft,
  pr,
  taskId,
}: {
  project?: DuckyProject;
  data: Snapshot;
  draft?: Draft;
  // The pull request whose conflicts to fix.
  pr?: PR;
  taskId: string;
}) {
  const source = draft?.source;
  const fixing = draft?.profile === "conflict-fixer";
  const botOf = useBotOf();
  // Opened from a task, the form offers only the agents of this one.
  const scoped = !!draft?.reuse && !source;
  const author = useQuery({
    enabled: fixing && !!project && !!pr,
    queryKey: ["author", project?.id, pr?.number, pr?.headRefOid],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(
        `/api/projects/${project!.id}/author?pr=${pr!.number}`,
        authorOffer,
        { signal },
      ),
  });
  const offer = author.isError ? undefined : author.data;
  const found = offer && "id" in offer ? offer.id : undefined;
  const reusable =
    (fixing || draft?.reuse) && project
      ? reusableAgents(data, project.id, scoped ? taskId : undefined)
      : [];
  // Only the author can fix the conflicts. Any other agent is a new one, from a bot.
  const agents = fixing ? reusable.filter((a) => a.id === found) : reusable;
  // It can become busy after the check, while the form is open.
  const authorId = fixing ? agents[0]?.id : undefined;
  const lost = data.agents.some(
    (a) => a.id === found && ["running", "waiting"].includes(a.status),
  )
    ? authorReasons.working
    : authorReasons.unavailable;
  const [picked, pick] = useKept("agent", () => {
    if (scoped) return agents.length === 1 ? agents[0].id : undefined;
    return source?.kind === "Agent" &&
      agents.some((a) => a.id === source.value.id)
      ? source.value.id
      : undefined;
  });
  // The author of the pull request, until the owner chooses a bot. Empty for a new agent.
  const id = (fixing && picked !== "" ? authorId : picked) ?? "";
  const agent = agents.find((a) => a.id === id);
  const cards = agents.map((a): Card => {
    const bot = botOf(a);
    const tool = orchestratorNames[a.orchestrator];
    return {
      id: a.id,
      picture: bot?.picture,
      sign: <ToolLogo tool={a.orchestrator} />,
      name: bot?.name ?? toolName(a),
      details: [a.title, `${tool} · ${a.branch ?? a.workspace?.name ?? a.id}`],
      badge: fixing ? "Wrote this pull request" : undefined,
      checked: a.id === id,
      pick: () => pick(a.id),
    };
  });
  return {
    fixing,
    // The form starts no new agent.
    only: !!draft?.reuse,
    id,
    agent,
    // The bot that started it.
    name: agent && botOf(agent)?.name,
    cards,
    pick,
    reuse: fixing ? !!id : !!draft?.reuse,
    checking: author.isFetching,
    // The owner did not choose yet, and the check can still choose.
    undecided: author.isFetching && picked === undefined,
    // Why the author is not selected.
    refusal: author.isError
      ? "Ducky could not check it."
      : offer && ("reason" in offer ? offer.reason : !authorId && lost),
  };
}

// What to know about the agent that was chosen, or was not.
export function ExistingAgentNote({
  existing: { fixing, id, agent, checking, refusal },
}: {
  existing: ReturnType<typeof useExistingAgent>;
}) {
  if (checking)
    return (
      <small role="status">Checking which agent wrote this pull request…</small>
    );
  return (
    <>
      {id && !agent && (
        <p role="alert">
          This agent is busy or unavailable. Choose another agent.
        </p>
      )}
      {fixing && refusal && (
        <small>
          The agent that wrote this pull request is not selected.{" "}
          <span>{refusal}</span>
        </small>
      )}
    </>
  );
}

// The setup that an agent keeps.
export const ExistingSetup = ({ agent }: { agent: Agent }) => (
  <>
    <p>It continues its conversation, with its current model.</p>
    <small className="wrap-anywhere">
      <AgentAccount agent={agent} />
    </small>
  </>
);
