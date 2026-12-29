import { toolNames } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { inOrder } from "../../shared/roadmaps.ts";
import { type ShownRoadmap } from "../../shared/schema/roadmaps.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import { agentsAtWork, waitingFor } from "../lib/steps.ts";

type Props = {
  id: string;
  change: { type: "stop" } | { type: "retry" | "leave"; launchId: string };
};

const titles = {
  stop: ["Stop this plan?", "Stop the plan", "Stopping…"],
  retry: ["Try this step again?", "Try again", "Starting…"],
  leave: ["Leave this step out?", "Leave it out", "Leaving it out…"],
};

function ConfirmRoadmap({ id, change }: Props) {
  const { close, data } = useDucky();
  const { act, busy, error } = useRoadmapChange();
  const roadmap = data.roadmaps?.find((r) => r.id === id);
  const [title, confirm, sending] = titles[change.type];
  if (!roadmap) return <Dialog.Title>This plan is gone</Dialog.Title>;
  return (
    <>
      <Dialog.Title>{title}</Dialog.Title>
      {change.type === "stop" ? (
        <Stop roadmap={roadmap} />
      ) : (
        <Stuck roadmap={roadmap} {...change} />
      )}
      {error && (
        <p role="alert" className="failed">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => act({ ...change, id })}
        >
          {busy ? sending : confirm}
        </button>
      </div>
    </>
  );
}

function Stop({ roadmap }: { roadmap: ShownRoadmap }) {
  const { data } = useDucky();
  const count = agentsAtWork(roadmap, data).length;
  return (
    <p>
      Ducky starts no other step, and you cannot start this plan again.{" "}
      {count === 0
        ? "None of its agents works now."
        : count === 1
          ? "1 agent works now. It goes on, and the card then links to it."
          : `${count} agents work now. They go on, and the card then links to each one.`}
    </p>
  );
}

function Stuck({
  roadmap,
  type,
  launchId,
}: {
  roadmap: ShownRoadmap;
  type: "retry" | "leave";
  launchId: string;
}) {
  const step = roadmap.steps.find((s) => s.launchId === launchId);
  if (!step)
    return <p>This step changed. Close this, then look at the plan.</p>;
  const { key, state, title } = step;
  const next = waitingFor(key, { ...roadmap, steps: inOrder(roadmap.steps) });
  const started = state.kind === "held";
  return (
    <>
      <p>{title}</p>
      {"reason" in state && <p className="waiting">{state.reason}</p>}
      {state.kind === "unconfirmed" && (
        <p>
          An agent may be running already. Look in {toolNames("or")} before you
          continue.
        </p>
      )}
      {type === "retry" ? (
        <p>
          This starts a new agent with the prompt that you approved.
          {started &&
            " The earlier agent and its pull request stay as they are."}
        </p>
      ) : (
        <>
          <p>
            Ducky does not finish this step.
            {started &&
              " Its agent and its pull request stay as they are."}{" "}
            {next.length
              ? "These steps then start without its work, once the rest that they wait for is done:"
              : "No step waits for it."}
          </p>
          {next.length > 0 && (
            <ul className="mb-4 list-disc pl-5">
              {next.map((s) => (
                <li key={s.key}>{s.title}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

export const roadmapChange: Popup<Props> = { Content: ConfirmRoadmap };
