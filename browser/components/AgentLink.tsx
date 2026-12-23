import { ArrowUpRight } from "lucide-react";
import { createContext, useContext } from "react";
import { remote } from "../lib/connection.ts";
import { orchestratorNames, type Agent } from "../../shared/schema.ts";

export const OpenAgent = createContext<(agent: Agent) => void>(() => {});

export function AgentLink({ agent }: { agent: Agent }) {
  const open = useContext(OpenAgent);
  // The apps run on the Mac, not on the device showing this page.
  if (remote) return null;
  if (agent.url?.startsWith("paseo://h/"))
    return (
      <a className="agent-link" href={agent.url}>
        Open in Paseo <ArrowUpRight />
      </a>
    );
  if (!agent.canOpen) return null;
  return (
    <button className="agent-link" onClick={() => open(agent)}>
      Open in {orchestratorNames[agent.orchestrator]} <ArrowUpRight />
    </button>
  );
}
