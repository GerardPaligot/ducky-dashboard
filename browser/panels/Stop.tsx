import { Dialog } from "@base-ui/react/dialog";
import { type Agent } from "../../shared/schema/agents.ts";
import { ActionState } from "../components/ActionState.tsx";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { Reason } from "../components/ui.tsx";
import { useAction } from "../lib/runs.ts";
import { toolProblem, type Entry } from "../lib/work.ts";

type Props = {
  agent: Agent;
  // The panel to return to.
  from?: Entry;
};

function Stop({ agent, from }: Props) {
  const { data, finish, finishOn, report } = useDucky();
  const gone = useGone();
  const problem = toolProblem(agent.orchestrator, data);
  const action = useAction(() => {
    if (from && !gone.current) finishOn(from);
    else finish();
    report("Stop requested");
  });
  return (
    <>
      <Dialog.Title>Stop this run?</Dialog.Title>
      <p>{agent.title}</p>
      <button
        className="secondary failed"
        disabled={action.isPending || !!problem}
        onClick={() => action.mutate({ type: "stop", id: agent.id })}
      >
        Confirm stop
      </button>
      <Reason>{problem}</Reason>
      <ActionState action={action} />
    </>
  );
}

export const stop: Popup<Props> = {
  origin: ({ from }) => from,
  Content: Stop,
};
