import { agentProblem } from "../../shared/state/computers.ts";
import { onAgent, useClick, useOff } from "../lib/clicking.ts";
import { type Again } from "../lib/clicks.ts";
import { useForm } from "../lib/forms.ts";
import { ActButton } from "./ui.tsx";
import { CircleCheck, Undo2 } from "lucide-react";
import { type ReactNode } from "react";
import {
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  asksPermission,
  permissionLabel,
  type Entry,
} from "../../shared/state/work.ts";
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

// Marks an agent as finished, or removes the mark. A dialog gives `again`, which shows it once
// more after a failure.
export function useFinish(agent: Agent, again?: Again) {
  const act = useClick();
  const form = useForm();
  const on = onAgent(agent.id);
  return {
    off: useOff(on),
    // The version of the agent that the owner read.
    finish: (finished: boolean) =>
      act({
        kind: "finished",
        ...{ on, again, form, title: agent.title },
        request: { agentId: agent.id, updatedAt: agent.updatedAt, finished },
        said: () => (finished ? "Marked as finished" : "Mark removed"),
      }),
  };
}

export function MarkFinished({ agent, from }: { agent: Agent; from: Entry }) {
  const { data, show } = useDucky();
  const { finish, off } = useFinish(agent);
  const progress = progressOf(agent);
  const marked = progress.kind === "finished" && !!progress.marked;
  // Ducky can remove a mark by itself.
  const problem = marked ? undefined : agentProblem(agent, data);
  if (agent.status === "running" || (progress.kind === "finished" && !marked))
    return null;
  // Work that is not on the code service, or that Ducky could not check, can be
  // forgotten.
  const asks =
    !marked && (agent.unpushed || ("note" in progress && progress.note));
  return (
    <>
      <ActButton
        className="secondary mb-4"
        off={off}
        disabled={!!problem}
        onClick={() =>
          asks ? show({ kind: "finish", agent, source: from }) : finish(!marked)
        }
      >
        {marked ? <Undo2 /> : <CircleCheck />}
        {marked ? "Undo finished" : "Mark as finished"}
      </ActButton>
      <Reason>{problem ?? off}</Reason>
    </>
  );
}
