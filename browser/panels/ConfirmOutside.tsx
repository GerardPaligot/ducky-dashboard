import { Dialog } from "@base-ui/react/dialog";
import { ReadOutside } from "../components/Outside.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { type Entry } from "../../shared/state/work.ts";

// The task, and the panel to return to.
type Props = { taskId: string; source?: Entry };

function ConfirmOutside({ taskId, source }: Props) {
  const { close, finish, finishOn } = useDucky();
  return (
    <>
      <Dialog.Title>Read a text from outside</Dialog.Title>
      <ReadOutside
        taskId={taskId}
        cancel={close}
        done={() => {
          finish();
          if (source) finishOn(source);
        }}
      />
    </>
  );
}

export const outside: Popup<Props> = {
  className: "outside-form",
  origin: ({ source }) => source,
  Content: ConfirmOutside,
};
