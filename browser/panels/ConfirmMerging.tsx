import { FormNote } from "../components/ClickNotes.tsx";
import { closedNames } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useKept } from "../lib/forms.ts";
import { asksOnly, decidesAlone } from "../../shared/asking.ts";
import { answererOf, chiefOf } from "../../shared/blocked.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { PublicRisk } from "../components/PublicRisk.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

type Props = { project: DuckyProject };

// Asks before Ducky merges in a project without the owner.
function ConfirmMerging({ project }: Props) {
  const { name, sourceId } = project;
  const { close, data, finish } = useDucky();
  const [answers, setAnswers] = useKept("answers", false);
  // Without a Chief of Staff, nobody could answer.
  const offers =
    !!chiefOf(data.bots, sourceId) &&
    answererOf(
      { answering: data.workflows?.answering, follows: data.follows },
      sourceId,
    ) !== "lead";
  const { act } = useWorkflowChange({
    done: () => finish(),
    again: { kind: "merging", ...{ project } },
  });
  return (
    <>
      <Dialog.Title>Let Ducky merge in {name}?</Dialog.Title>
      <FormNote />
      <p>
        The Chief of Staff decides if the work is finished. Then Ducky merges
        the pull request, and you get one notification with its decisions. A{" "}
        {closedNames()} that needs no pull request is completed in the same way,
        with its result as a comment.
      </p>
      <p>
        {decidesAlone} {asksOnly}
      </p>
      <ul className="merge-risks">
        <li className="waiting">
          Nobody else looks at the work before it is merged.
        </li>
        <li>Ducky starts an agent that failed again, once and without you.</li>
        <li>It does not fit a project where a merge also deploys.</li>
        <li>It does not fit a repository that belongs to a company.</li>
        <PublicRisk project={project} />
      </ul>
      {offers && (
        <label className="merge-answers">
          <input
            type="checkbox"
            checked={answers}
            onChange={(e) => setAnswers(e.target.checked)}
          />
          Let it also answer a blocked agent, without you
        </label>
      )}
      <p>
        You can go back to <b>You</b> at any time. No merge starts after that.
      </p>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          onClick={() =>
            act({
              ...{ type: "merging", sourceId, by: "lead" },
              // Without it, the project keeps its choice, which can be the one of its team.
              ...(offers && answers && { answering: "lead" }),
            })
          }
        >
          Let Ducky merge
        </button>
      </div>
    </>
  );
}

export const merging: Popup<Props> = {
  form: ({ project }) => "merges " + project.sourceId,
  Content: ConfirmMerging,
};
