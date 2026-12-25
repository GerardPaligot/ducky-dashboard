import { ArrowUpRight } from "lucide-react";
import { createContext, useContext } from "react";
import { remote } from "../lib/connection.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

export const OpenAgent = createContext<(agent: Agent) => void>(() => {});

export function AgentLink({ agent }: { agent: Agent }) {
  const open = useContext(OpenAgent);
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
    <button className="agent-link" onClick={() => open(agent)}>
      Open in {orchestratorNames[agent.orchestrator]} <ArrowUpRight />
    </button>
  );
}
