import { ArrowUpRight } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { remote, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { appLink, toolProblem } from "../lib/work.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

// Asks the Mac to show an agent in its tool. Orca shows only its folder.
export function useOpening() {
  const { notify, report } = useDucky();
  return useMutation({
    mutationFn: ({ id }: Agent) =>
      send("/api/action", { type: "open", id }, "Action failed"),
    onSuccess(_, { chat, orchestrator, talk, title }) {
      const tool = orchestratorNames[orchestrator];
      report(
        chat
          ? `${tool} shows the folder of this ${talk ? "task" : "project"}. Look for “${title}”.`
          : "Opened in " + tool,
      );
    },
    onError: (error) => notify(error.message, true),
  });
}

export function AgentLink({
  agent,
  name,
}: {
  agent: Agent;
  // Its bot, where the button must say whom it opens.
  name?: string;
}) {
  const { data } = useDucky();
  const problem = toolProblem(agent.orchestrator, data);
  const opening = useOpening();
  const link = appLink(agent);
  const open = name ? "Open " + name : "Open";
  if (link)
    return (
      <a className="agent-link" href={link}>
        {open} in Paseo <ArrowUpRight />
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
      onClick={() => opening.mutate(agent)}
    >
      {open} in {orchestratorNames[agent.orchestrator]} <ArrowUpRight />
    </button>
  );
}
