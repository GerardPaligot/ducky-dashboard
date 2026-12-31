import { Dialog } from "@base-ui/react/dialog";
import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useSplitChange } from "../lib/split-clicks.ts";
import { asPlan } from "../lib/splits.ts";
import { agentsAtWork, waitingFor } from "../lib/steps.ts";
import { type Entry } from "../lib/work.ts";
import { type ShownSplit } from "../../shared/schema/splits.ts";

type Props = {
  split: ShownSplit;
  change: { type: "stop" } | { type: "leave"; launchId: string };
  // The panel to return to. A task with an address needs none.
  from?: Entry;
};

function ConfirmSplit({ split: asked, change, from }: Props) {
  const { close, data, finish, finishOn } = useDucky();
  const split = data.splits?.find((s) => s.id === asked.id) ?? asked;
  const { act, off } = useSplitChange(split, {
    ...{ kind: "splitChange", split, change, from },
  });
  const isStop = change.type === "stop";
  function confirm() {
    const { id, version } = split;
    const accepted = act(
      change.type === "stop"
        ? { type: "stop", id, version }
        : { ...change, id },
    );
    if (!accepted) return;
    if (from) finishOn(from);
    else finish();
  }
  return (
    <>
      <Dialog.Title>
        {isStop ? "Stop this split?" : "Leave this sub task out?"}
      </Dialog.Title>
      <FormNote />
      {change.type === "stop" ? (
        <Stop split={split} />
      ) : (
        <Leave split={split} launchId={change.launchId} />
      )}
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton className="primary" off={off} onClick={confirm}>
          {isStop ? "Stop the split" : "Leave it out"}
        </ActButton>
      </div>
    </>
  );
}

function Stop({ split }: { split: ShownSplit }) {
  const { data } = useDucky();
  const count = agentsAtWork(asPlan(split), data).length;
  return (
    <>
      <p>
        Ducky starts nothing more for this task, and you cannot start this split
        again. The task stays open.
      </p>
      {split.state.kind === "running" && (
        <p>
          The pull requests that are open stay open.
          {count > 0 &&
            (count === 1
              ? " 1 agent works now. It ends its turn, and nothing follows it."
              : ` ${count} agents work now. They end their turn, and nothing follows them.`)}
        </p>
      )}
    </>
  );
}

function Leave({ split, launchId }: { split: ShownSplit; launchId: string }) {
  const plan = asPlan(split);
  const step = plan.steps.find((s) => s.launchId === launchId);
  if (!step)
    return <p>This sub task changed. Close this, then look at the task.</p>;
  const { key, state, title } = step;
  const next = waitingFor(key, plan);
  return (
    <>
      <p>{title}</p>
      {"reason" in state && <p className="waiting">{state.reason}</p>}
      <p>
        Ducky does not finish it.
        {state.kind === "held" &&
          " Its agent and its pull request stay as they are."}{" "}
        {next.length
          ? "These then start without its work:"
          : "No other sub task waits for it."}
      </p>
      {next.length > 0 && (
        <ul className="mb-4 list-disc pl-5">
          {next.map((s) => (
            <li key={s.key}>{s.title}</li>
          ))}
        </ul>
      )}
    </>
  );
}

export const splitChange: Popup<Props> = {
  origin: ({ from }) => from,
  form: ({ change, split }) => `split:${split.id}:${change.type}`,
  renew: (props, { splits }) => ({
    ...props,
    split: splits?.find((s) => s.id === props.split.id) ?? props.split,
  }),
  Content: ConfirmSplit,
};
