import { Tabs } from "@base-ui/react/tabs";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  conflictLimit,
  promptLimit,
  type NextSteps,
} from "../../shared/schema/launch.ts";
import { Blanks } from "./NextSteps.tsx";

export type Prompt = {
  id: string;
  name: string;
  text: string;
  // How many characters it has over its limit.
  excess: number;
};

// The prompt of a start and those of its next steps, in the order of the work.
export function promptsOf(
  start: string,
  limit: number,
  { open, review = [], fix, conflicts }: NextSteps = {},
  bots: Bot[] = [],
  // The prompt of the designer, when a design comes first.
  design?: string,
): Prompt[] {
  const nameOf = (id?: string) => bots.find((b) => b.id === id)?.name;
  const all = [
    { id: "design", name: "Design", text: design },
    design === undefined
      ? { id: "start", name: "Start", text: start }
      : { id: "build", name: "Build", text: start },
    { id: "open", name: "Open PR", text: open?.prompt },
    ...review.map(({ bot, prompt }) => ({
      id: bot!.id,
      name: "Review · " + nameOf(bot?.id),
      text: prompt,
    })),
    { id: "fix", name: "Fix findings", text: fix?.prompt },
    { id: "conflicts", name: "Fix conflicts", text: conflicts?.prompt },
  ];
  return all.flatMap(({ text, ...prompt }) =>
    text === undefined
      ? []
      : {
          ...prompt,
          text,
          excess:
            text.length - (prompt.id === "start" ? limit : promptLimit.project),
        },
  );
}

const shorten: Record<string, string> = {
  design:
    "the direction, the format of the design or the instructions of its bot.",
  start: "your instructions, or those of the bot.",
};

// What Ducky fills in once the work reaches it.
function filled(prompts: Prompt[]) {
  const design = prompts.some((p) => p.id === "design");
  const parts = [
    ...(design ? ["the name of the file of the design"] : []),
    ...(prompts.length > (design ? 2 : 1)
      ? ["the number of the pull request", "its commit", "the findings"]
      : []),
  ];
  const last = parts.pop();
  return parts.length ? parts.join(", ") + " and " + last : last;
}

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
  // A step can go away meanwhile.
  const { id } = prompts.find((p) => p.id === shown) ?? prompts[0];
  return (
    <div className="prompts">
      <button className="textbtn" onClick={back}>
        <ArrowLeft />
        Back
      </button>
      <h2>The full prompts</h2>
      <Tabs.Root ref={tabs} value={id} onValueChange={(id) => show(id)}>
        <Tabs.List activateOnFocus aria-label="Prompts" className="prompt-tabs">
          {prompts.map(({ id, name, excess }) => (
            <Tabs.Tab
              key={id}
              value={id}
              className={excess > 0 ? "failed" : ""}
            >
              {name}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {prompts.map(({ id, text, excess }) => (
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
      {prompts.length > 1 && (
        <small>
          Ducky adds only what is marked in the prompts: {filled(prompts)}.
        </small>
      )}
      {waiting && <small role="status">{waiting}</small>}
    </div>
  );
}
