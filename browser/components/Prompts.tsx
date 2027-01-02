import { Tabs } from "@base-ui/react/tabs";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { type Prompt } from "../../shared/start-prompts.ts";
import { conflictLimit } from "../../shared/schema/launch.ts";
import { type Asking } from "../lib/prompts.ts";
import { Added, Blanks } from "./NextSteps.tsx";

const shorten: Record<string, string> = {
  design:
    "the direction, the format of the design or the instructions of its bot.",
  start: "your instructions, or those of the bot.",
};

export const LongPrompts = ({
  prompts,
  show,
}: {
  prompts: Prompt[];
  show: (id: string) => void;
}) =>
  prompts.map(
    ({ id, name, excess }) =>
      excess > 0 && (
        <p key={id} role="alert" className="failed">
          The prompt “{name}” is {excess}{" "}
          {excess === 1 ? "character" : "characters"} too long. Shorten{" "}
          {shorten[id] ?? "the instructions of its bot."}{" "}
          <button className="inline-action" onClick={() => show(id)}>
            See it
          </button>
        </p>
      ),
  );

// Why the service wrote none, next to the button that waits for them.
export const PromptProblem = ({ problem, refetch }: Asking) =>
  problem && (
    <p role="alert" className="failed">
      {problem}{" "}
      <button type="button" className="inline-action" onClick={refetch}>
        Try again
      </button>
    </p>
  );

// In the place of a prompt that is on its way.
export const Preparing = ({ waits }: Pick<Asking, "waits">) =>
  waits && <p role="status">Preparing the prompt…</p>;

// Nothing can be written before the form is filled.
const none: Prompt[] = [{ id: "start", name: "Start", text: "", excess: 0 }];

// The exact text of each prompt, in the place of the form.
export function Prompts({
  prompts,
  shown,
  show,
  empty,
  waiting,
  back,
}: {
  prompts: Prompt[];
  shown: string;
  show: (id: string) => void;
  // Why there is no prompt to start with.
  empty?: string;
  // Why the prompts of the next steps are missing.
  waiting?: string;
  back: () => void;
}) {
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Before the next frame, the arrow keys would not know which tab has the focus.
    const frame = requestAnimationFrame(() =>
      tabs.current
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    // It would close the dialog, and lose the form. A click on a text moves the focus
    // out of this view, so the window listens, before the dialog.
    const leave = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      back();
    };
    window.addEventListener("keydown", leave, true);
    return () => window.removeEventListener("keydown", leave, true);
  }, [back]);
  const list = prompts.length ? prompts : none;
  // A step can go away meanwhile.
  const { id } = list.find((p) => p.id === shown) ?? list[0];
  return (
    <div className="prompts">
      <button className="textbtn" onClick={back}>
        <ArrowLeft />
        Back
      </button>
      <h2>The full prompts</h2>
      <Tabs.Root ref={tabs} value={id} onValueChange={(id) => show(id)}>
        <Tabs.List activateOnFocus aria-label="Prompts" className="prompt-tabs">
          {list.map(({ id, name, excess }) => (
            <Tabs.Tab
              key={id}
              value={id}
              className={excess > 0 ? "failed" : ""}
            >
              {name}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {list.map(({ id, text, excess }) => (
          <Tabs.Panel key={id} value={id}>
            <p className="muted">
              <code>{text.length} characters</code>
              {excess > 0 && (
                <span className="failed"> · {excess} too many</span>
              )}
              {id === "conflicts" &&
                ` · At any time until the pull request is merged or closed, at most ${conflictLimit} times.`}
            </p>
            <pre className="whole">{text ? <Blanks text={text} /> : empty}</pre>
          </Tabs.Panel>
        ))}
      </Tabs.Root>
      <Added prompts={prompts.map((p) => p.text)} />
      {waiting && <small role="status">{waiting}</small>}
    </div>
  );
}
