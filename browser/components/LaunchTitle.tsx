import { Dialog } from "@base-ui/react/dialog";
import { type PR } from "../../shared/schema/pulls.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { botUse } from "../../shared/schema/kinds.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { evaluatesIdea } from "../../shared/evaluations.ts";
import { acceptedIn } from "../../shared/lessons.ts";
import { taskLabel } from "../../shared/tasks.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { type Entry } from "../../shared/state/work.ts";
import { type Draft } from "./AgentActions.tsx";
import { FormNote } from "./ClickNotes.tsx";
import { BlockedBy } from "./TaskState.tsx";

// What the launch is about. The pull request comes first, then the task.
export function LaunchTitle({
  project,
  number,
  pr,
  task,
  entry,
  draft,
  name,
  use,
}: {
  // The name of the project.
  project?: string;
  number?: number;
  // Absent while Ducky did not find it.
  pr?: PR;
  task?: Task;
  // What a run without a project is about.
  entry?: Entry;
  draft?: Draft;
  // The bot, once it is chosen, and what it does.
  name?: string;
  use?: ProfileId;
}) {
  const { challenge, lessons, plan, repair, source } = draft ?? {};
  const from = pr ?? task ?? plan ?? entry?.value ?? source?.value;
  const item = number
    ? "#" + number
    : task
      ? !draft?.writes && taskLabel(task.id)
      : entry?.kind === "PR" && "#" + entry.value.number;
  return (
    <>
      <Dialog.Title>
        {repair
          ? `Fix ${repair.branch}`
          : lessons
            ? draft?.compass
              ? "Write the principles and goals"
              : draft?.cleanup
                ? "Do an accepted cleanup"
                : "Write the accepted rules"
            : draft?.writes
              ? evaluatesIdea(draft.profile)
                ? "Evaluate an idea"
                : "New work"
              : from?.title}
      </Dialog.Title>
      <p className="place">
        {[
          project,
          item,
          repair && `${repair.branch} is broken`,
          draft?.cleanup && lessons?.cleanup?.title,
          lessons &&
            !draft?.cleanup &&
            counted(
              acceptedIn(lessons).length,
              draft?.compass ? "file" : "accepted rule",
            ),
          challenge
            ? "Second opinion about its design"
            : use && botUse(name ? { name } : undefined, use),
          plan && "Planned agent",
        ]
          .filter(Boolean)
          .join(" · ")}
        {use === "conflict-fixer" && (
          <>
            {" · Conflicts with "}
            <code>{pr?.baseRefName}</code>
          </>
        )}
      </p>
      <FormNote />
      {task && <BlockedBy task={task} />}
    </>
  );
}
