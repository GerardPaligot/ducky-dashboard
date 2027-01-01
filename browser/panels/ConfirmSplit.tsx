import { Dialog } from "@base-ui/react/dialog";
import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useSplitChange } from "../lib/split-clicks.ts";
import {
  maybeRunning,
  startsAgain,
  stopSplitNotes,
} from "../../shared/state/follow-notes.ts";
import { asPlan } from "../../shared/state/splits.ts";
import { waitingFor } from "../../shared/state/steps.ts";
import { type Entry } from "../../shared/state/work.ts";
import { type ShownSplit } from "../../shared/schema/splits.ts";

type Props = {
  split: ShownSplit;
  change: { type: "stop" } | { type: "retry" | "leave"; launchId: string };
  // The panel to return to. A task with an address needs none.
  from?: Entry;
};

const titles = {
  stop: ["Stop this split?", "Stop the split"],
  retry: ["Try this sub task again?", "Try again"],
  leave: ["Leave this sub task out?", "Leave it out"],
};

function ConfirmSplit({ split: asked, change, from }: Props) {
  const { close, data, finish, finishOn } = useDucky();
  const split = data.splits?.find((s) => s.id === asked.id) ?? asked;
  const { act, off } = useSplitChange(split, {
    ...{ kind: "splitChange", split, change, from },
  });
  const [title, confirms] = titles[change.type];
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
      <Dialog.Title>{title}</Dialog.Title>
      <FormNote />
      {change.type === "stop" ? (
        <Stop split={split} />
      ) : (
        <Stuck split={split} {...change} />
      )}
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton className="primary" off={off} onClick={confirm}>
          {confirms}
        </ActButton>
      </div>
    </>
  );
}

function Stop({ split }: { split: ShownSplit }) {
  const { data } = useDucky();
  return stopSplitNotes(split, data).map((note) => <p key={note}>{note}</p>);
}

function Stuck({
  split,
  type,
  launchId,
}: {
  split: ShownSplit;
  type: "retry" | "leave";
  launchId: string;
}) {
  const plan = asPlan(split);
  const step = plan.steps.find((s) => s.launchId === launchId);
  if (!step)
    return <p>This sub task changed. Close this, then look at the task.</p>;
  const { key, state, title } = step;
  const next = waitingFor(key, plan);
  const started = state.kind === "held";
  return (
    <>
      <p>{title}</p>
      {"reason" in state && <p className="waiting">{state.reason}</p>}
      {state.kind === "unconfirmed" && <p>{maybeRunning()}</p>}
      {type === "retry" ? (
        <p>{startsAgain(started)}</p>
      ) : (
        <>
          <p>
            Ducky does not finish it.
            {started &&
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
