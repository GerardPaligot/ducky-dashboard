import { agentProblem } from "../../shared/state/computers.ts";
import { computerOf } from "../../shared/places.ts";
import { ArrowUpRight } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { canOpen } from "../lib/chats.ts";
import { remote, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { appLink } from "../../shared/state/work.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

// Asks the Mac to show an agent in its tool. It can show only the folder of one of the Mac, and
// the conversation itself of one of another computer.
export function useOpening() {
  const { notify, report } = useDucky();
  const [isLate, setLate] = useState(false);
  const opening = useMutation({
    async mutationFn({ id }: Agent) {
      setLate(false);
      const late = setTimeout(() => setLate(true), 2000);
      try {
        return await send("/api/action", { type: "open", id }, "Action failed");
      } finally {
        clearTimeout(late);
      }
    },
    onSuccess(_, { chat, id, orchestrator, talk, title }) {
      const tool = orchestratorNames[orchestrator];
      report(
        chat && !computerOf(id)
          ? `${tool} shows the folder of this ${talk ? "task" : "project"}. Look for “${title}”.`
          : "Opened in " + tool,
      );
    },
    // The reason has names to look for in the tool.
    onError: (error, { id }) => notify(error.message, true, !!computerOf(id)),
  });
  // Another computer can take long, so its button says it until the answer.
  const wait =
    opening.isPending && computerOf(opening.variables.id)
      ? isLate
        ? "Still trying…"
        : "Opening…"
      : undefined;
  return { ...opening, wait };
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
  const problem = agentProblem(agent, data);
  const opening = useOpening();
  const link = appLink(agent);
  const open = name ? "Open " + name : "Open";
  if (link)
    return (
      <a className="agent-link" href={link}>
        {open} in {orchestratorNames[agent.orchestrator]} <ArrowUpRight />
      </a>
    );
  // Ducky opens the others with a command on the Mac, so not from another device.
  if (remote || !canOpen(agent, data)) return null;
  return (
    <button
      className="agent-link"
      disabled={!!problem}
      title={problem}
      // A disabled button would lose the focus.
      aria-disabled={!!opening.wait}
      onClick={() => {
        if (!opening.wait) opening.mutate(agent);
      }}
    >
      {opening.wait ?? (
        <>
          {open} in {orchestratorNames[agent.orchestrator]} <ArrowUpRight />
        </>
      )}
    </button>
  );
}
