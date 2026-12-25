import { ArrowUpRight } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { remote, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { toolProblem } from "../lib/work.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

export function AgentLink({ agent }: { agent: Agent }) {
  const { data, notify, report } = useDucky();
  const problem = toolProblem(agent.orchestrator, data);
  const opening = useMutation({
    mutationFn: () =>
      send("/api/action", { type: "open", id: agent.id }, "Action failed"),
    onSuccess: () =>
      report("Opened in " + orchestratorNames[agent.orchestrator]),
    onError: (error) => notify(error.message, true),
  });
  if (agent.url?.startsWith("paseo://h/"))
    return (
      <a className="agent-link" href={agent.url}>
        Open in Paseo <ArrowUpRight />
      </a>
    );
  // Ducky opens the others with a command on the Mac. Orca's phone app cannot
  // be sent to an agent: each phone names the Mac with an ID of its own.
  if (remote || !agent.canOpen) return null;
  return (
    <button
      className="agent-link"
      disabled={!!problem}
      title={problem}
      onClick={() => opening.mutate()}
    >
      Open in {orchestratorNames[agent.orchestrator]} <ArrowUpRight />
    </button>
  );
}
