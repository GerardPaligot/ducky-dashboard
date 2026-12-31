import { agentProblem } from "../../shared/state/computers.ts";
import { Dialog } from "@base-ui/react/dialog";
import { type Agent } from "../../shared/schema/agents.ts";
import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { onAgent, useClick, useOff } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { useForm } from "../lib/forms.ts";
import { type Popup } from "../lib/popup.ts";
import { type Entry } from "../../shared/state/work.ts";

type Props = {
  agent: Agent;
  // The panel to return to.
  from?: Entry;
};

function Stop({ agent, from }: Props) {
  const { data, finish, finishOn } = useDucky();
  const act = useClick();
  const form = useForm();
  const on = onAgent(agent.id);
  const off = useOff(on);
  const problem = agentProblem(agent, data);
  return (
    <>
      <Dialog.Title>Stop this run?</Dialog.Title>
      <FormNote />
      <p>{agent.title}</p>
      <ActButton
        className="secondary failed"
        disabled={!!problem}
        off={off}
        onClick={() => {
          const accepted = act({
            ...{ kind: "action", title: agent.title, on, form },
            request: { type: "stop", id: agent.id },
            again: { kind: "stop", agent, from },
            said: () => "Stop requested",
          });
          if (!accepted) return;
          if (from) finishOn(from);
          else finish();
        }}
      >
        Confirm stop
      </ActButton>
      <Reason>{problem ?? off}</Reason>
    </>
  );
}

export const stop: Popup<Props> = {
  origin: ({ from }) => from,
  form: ({ agent }) => "stop:" + agent.id,
  Content: Stop,
};
