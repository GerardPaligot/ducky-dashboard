import { useMutation } from "@tanstack/react-query";
import { type Agent } from "../../shared/schema/agents.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

// Why an agent that ended is not in "Needs you", and how to put it back.
export function Cleared({ agent }: { agent: Agent }) {
  const { refresh, report } = useDucky();
  const showing = useMutation({
    mutationFn: async () => {
      await send("/api/show-again", { agentId: agent.id });
      report("This agent is in “Needs you” again");
      await refresh();
    },
  });
  if (!agent.cleared) return null;
  return (
    <>
      <div className="line">
        <span>Cleared: {agent.cleared}</span>
        <button
          className="secondary shrink-0 whitespace-nowrap"
          disabled={showing.isPending}
          onClick={() => showing.mutate()}
        >
          Show again
        </button>
      </div>
      {showing.isError && (
        <p role="alert" className="failed">
          {showing.error.message}
        </p>
      )}
    </>
  );
}
