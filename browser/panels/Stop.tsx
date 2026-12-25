import { Dialog } from "@base-ui/react/dialog";
import { type Agent } from "../../shared/schema/agents.ts";
import { ActionState } from "../components/ActionState.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { Reason } from "../components/ui.tsx";
import { useAction } from "../lib/runs.ts";
import { toolProblem } from "../lib/work.ts";

type Props = { agent: Agent };

function Stop({ agent }: Props) {
  const { data, finish, report } = useDucky();
  const problem = toolProblem(agent.orchestrator, data);
  const action = useAction(() => {
    finish();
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

export const stop: Popup<Props> = { Content: Stop };
