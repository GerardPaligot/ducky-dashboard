import { FormNote } from "../components/ClickNotes.tsx";
import { Dialog } from "@base-ui/react/dialog";
import { asksOnly } from "../../shared/asking.ts";
import { answerLimit, choiceOf } from "../../shared/blocked.ts";
import { ownerHours } from "../../shared/schema/later.ts";
import { type AnswererChoice } from "../../shared/schema/blocks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { teamNameOf } from "../../shared/team.ts";
import { answererNames, reachOfTeam } from "../../shared/state/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { isTeam } from "../lib/team.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

type Props = {
  project: DuckyProject;
  by: Exclude<AnswererChoice, "you">;
};

// Asks before agents get answers without the owner, in a project or in all those that do as
// their team.
function ConfirmAnswering({ project, by }: Props) {
  const { close, data, finish } = useDucky();
  const { act } = useWorkflowChange({
    done: () => finish(),
    again: { kind: "answering", ...{ project, by } },
  });
  const { name, sourceId } = project;
  const inTeam = isTeam(project);
  const team = linkOf(data, sourceId)?.team ?? "";
  // What it means here, also for the one that does as its team.
  const wanted =
    (by === "team" ? choiceOf(data.workflows?.answering, team) : by) === "later"
      ? "later"
      : "lead";
  const reach = inTeam ? reachOfTeam(data, sourceId, wanted) : undefined;
  return (
    <>
      <Dialog.Title>
        {inTeam
          ? `Let the Chief of Staff answer for ${name}?`
          : `Let the Chief of Staff answer in ${name}?`}
      </Dialog.Title>
      <FormNote />
      {reach && <Reach reach={reach} />}
      {by === "team" && (
        <p>
          {teamNameOf(data, team)} says <b>{answererNames[wanted]}</b>. A later
          change there also changes {name}.
        </p>
      )}
      <p>
        When an agent stops before its step is done, the Chief of Staff reads
        what it wrote and its work, and answers it. You read the answers later.
        {wanted === "later" && (
          <>
            {" "}
            <b>You have {ownerHours} hours to answer first.</b>
          </>
        )}
      </p>
      <p>{asksOnly}</p>
      <ul className="merge-risks">
        <li className="waiting">
          Nobody else reads an answer before the agent gets it.
        </li>
        <li>
          An answer gives no permission. The agent keeps those of its step.
        </li>
        <li>After {answerLimit} answers at the same step, you decide.</li>
        <li>
          Each look is a message in the conversation of the task, and uses a
          part of your subscription.
        </li>
      </ul>
      <p>
        You can go back to <b>You</b> at any time. No answer is sent after that.
      </p>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          onClick={() =>
            act({ type: "answering", sourceId, by, named: reach?.ids })
          }
        >
          Let it answer
        </button>
      </div>
    </>
  );
}

// The projects that change with their team, and those that do not.
function Reach({
  reach: { changed, missing, off, own },
}: {
  reach: ReturnType<typeof reachOfTeam>;
}) {
  const others = [
    { names: missing, title: "No change without a Chief of Staff" },
    { names: off, title: "No change until the workflow is on" },
    { names: own, title: "No change, because you chose there" },
  ];
  return (
    <dl className="reach">
      <dt>The Chief of Staff then answers in</dt>
      {changed.length ? (
        changed.map((name) => <dd key={name}>{name}</dd>)
      ) : (
        <dd>No project for now</dd>
      )}
      {others.map(
        ({ names, title }) =>
          names.length > 0 && (
            <div key={title}>
              <dt>{title}</dt>
              {names.map((name) => (
                <dd key={name}>{name}</dd>
              ))}
            </div>
          ),
      )}
    </dl>
  );
}

export const answering: Popup<Props> = {
  form: ({ project }) => "answers " + project.sourceId,
  Content: ConfirmAnswering,
};
