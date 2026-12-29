import { useMutation } from "@tanstack/react-query";
import { CircleCheck, Undo2 } from "lucide-react";
import { type ReactNode } from "react";
import {
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type FinishedRequest } from "../../shared/schema/progress.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  asksPermission,
  permissionLabel,
  toolProblem,
  type Entry,
} from "../lib/work.ts";
import { Reason, Status } from "./ui.tsx";

// What remains to do about an agent. The same everywhere.
export const Progress = ({ agent }: { agent: Agent }) =>
  asksPermission(agent) ? (
    <Status tone="waiting">{permissionLabel}</Status>
  ) : (
    <Status tone={progressTone(agent)}>
      {agent.talk ? "Task chat" : progressLabel(agent)}
    </Status>
  );

// What Ducky could not check.
export function ProgressNote({ agent }: { agent: Agent }) {
  const progress = progressOf(agent);
  if (!("note" in progress) || !progress.note) return null;
  return <p className="muted wrap-anywhere">{progress.note}</p>;
}

// The end of the list of a task, closed until the owner opens it.
export function FinishedAgents({
  agents,
  row,
}: {
  agents: Agent[];
  row: (agent: Agent) => ReactNode;
}) {
  if (!agents.length) return null;
  return (
    <details className="finished-agents">
      <summary>
        Finished <code>{agents.length}</code>
      </summary>
      {agents.map(row)}
    </details>
  );
}

// Marks an agent as finished, or removes the mark.
export function useFinish(done: () => void = () => {}) {
  const { refresh, report } = useDucky();
  return useMutation({
    mutationFn: async (request: FinishedRequest) => {
      await send("/api/finished", request, "The mark was not saved.");
      // The button waits for the new label.
      await refresh();
    },
    onSuccess(_, { finished }) {
      done();
      report(finished ? "Marked as finished" : "Mark removed");
    },
    onError: () => void refresh(),
  });
}

export function MarkFinished({ agent, from }: { agent: Agent; from: Entry }) {
  const { data, show } = useDucky();
  const finish = useFinish();
  const progress = progressOf(agent);
  const marked = progress.kind === "finished" && !!progress.marked;
  // Ducky can remove a mark by itself.
  const problem = marked ? undefined : toolProblem(agent.orchestrator, data);
  if (agent.status === "running" || (progress.kind === "finished" && !marked))
    return null;
  // Work that is not on the code service, or that Ducky could not check, can be
  // forgotten.
  const asks =
    !marked && (agent.unpushed || ("note" in progress && progress.note));
  return (
    <>
      <button
        className="secondary mb-4"
        disabled={finish.isPending || !!problem}
        onClick={() =>
          asks
            ? show({ kind: "finish", agent, source: from })
            : finish.mutate({
                agentId: agent.id,
                updatedAt: agent.updatedAt,
                finished: !marked,
              })
        }
      >
        {marked ? <Undo2 /> : <CircleCheck />}
        {marked ? "Undo finished" : "Mark as finished"}
      </button>
      <Reason>{problem}</Reason>
      {finish.error && (
        <p role="alert" className="failed">
          {finish.error.message}
        </p>
      )}
    </>
  );
}
