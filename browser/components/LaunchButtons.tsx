import { Clock, Rocket, Send } from "lucide-react";
import { useId } from "react";
import { ActButton } from "./ui.tsx";

// The end of the form of an agent.
export function LaunchButtons({
  use,
  name = "agent",
  later,
  reason,
  off,
  showPrompts,
  cancel,
  submit,
}: {
  use: "send" | "run" | "start";
  // Who gets the work.
  name?: string;
  later: boolean;
  // Why the form is not ready.
  reason?: string;
  // Why nothing can start now, because of another click.
  off?: string;
  showPrompts: () => void;
  cancel: () => void;
  submit: () => void;
}) {
  const reasonId = useId();
  return (
    <div className="launch-actions">
      <button className="textbtn" onClick={showPrompts}>
        See the full prompts
      </button>
      <small id={reasonId}>{reason || off}</small>
      <button className="secondary" onClick={cancel}>
        Cancel
      </button>
      <ActButton
        className="primary"
        disabled={!!reason}
        off={off}
        aria-describedby={reasonId}
        onClick={submit}
      >
        {use === "send" ? <Send /> : later ? <Clock /> : <Rocket />}
        {use === "send"
          ? "Send to " + name
          : use === "run"
            ? "Start run"
            : `${later ? "Plan" : "Start"} ${name}`}
      </ActButton>
    </div>
  );
}
