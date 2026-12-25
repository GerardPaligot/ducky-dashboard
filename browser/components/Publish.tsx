import { GitPullRequestArrow } from "lucide-react";
import {
  publicationLabels,
  publicationState,
  publishLabel,
} from "../../shared/publish.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

// Sends the work of an agent to GitHub, and says what became of the last request.
export function Publish({
  agent,
  data,
  ask,
}: {
  agent: Agent;
  data: Snapshot;
  ask: (agent: Agent) => void;
}) {
  const { unsent } = agent;
  const offered = unsent && ["idle", "done"].includes(agent.status);
  const state = publicationState(agent, data.publications);
  if (!offered && !state) return null;
  const pending = state === "sent" || state === "uncertain";
  return (
    <div className="publish">
      {offered && (
        <button
          className="secondary"
          disabled={pending || !!unsent.blocked}
          onClick={() => ask(agent)}
        >
          <GitPullRequestArrow />
          {publishLabel(unsent)}
        </button>
      )}
      {state && (
        <span className={state === "sent" ? "muted" : "waiting"}>
          {publicationLabels[state]}
          {state === "uncertain" &&
            `. Check the agent in ${orchestratorNames[agent.orchestrator]} before you send again.`}
        </span>
      )}
      {offered && !pending && unsent.blocked && (
        <span className="muted">{unsent.blocked}</span>
      )}
    </div>
  );
}
