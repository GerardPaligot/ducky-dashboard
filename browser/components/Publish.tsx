import { GitPullRequestArrow } from "lucide-react";
import {
  publicationLabels,
  publicationState,
  publishLabel,
} from "../../shared/publish.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Entry } from "../../shared/state/work.ts";

export const canPublish = ({ status, unsent }: Agent) =>
  !!unsent && ["idle", "done"].includes(status);

// Sends the work of an agent to the code service, and says what became of the last
// request.
export function Publish({
  agent,
  data,
  source,
  main,
}: {
  agent: Agent;
  data: Snapshot;
  // The panel to return to.
  source?: Entry;
  main?: boolean;
}) {
  const { show } = useDucky();
  const { unsent } = agent;
  const offered = canPublish(agent) && unsent;
  const state = publicationState(agent, data.publications);
  if (!offered && !state) return null;
  const pending = state === "sent" || state === "uncertain";
  return (
    <div className="publish">
      {offered && (
        <button
          className={main ? "primary" : "secondary"}
          disabled={pending || !!unsent.blocked}
          onClick={() => show({ kind: "publish", agent, source })}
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
