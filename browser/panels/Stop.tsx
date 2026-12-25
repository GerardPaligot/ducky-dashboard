import { Dialog } from "@base-ui/react/dialog";
import { type Agent } from "../../shared/schema/agents.ts";
import { ActionState } from "../components/ActionState.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useAction } from "../lib/runs.ts";

type Props = { agent: Agent };

function Stop({ agent }: Props) {
  const { finish, report } = useDucky();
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
        disabled={action.isPending}
        onClick={() => action.mutate({ type: "stop", id: agent.id })}
      >
        Confirm stop
      </button>
      <ActionState action={action} />
    </>
  );
}

export const stop: Popup<Props> = { Content: Stop };
