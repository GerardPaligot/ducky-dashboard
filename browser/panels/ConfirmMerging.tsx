import { mergingWords } from "../../shared/state/workflow-words.ts";
import { FormNote } from "../components/ClickNotes.tsx";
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
    ) === "you";
  const { act } = useWorkflowChange({
    done: () => finish(),
    again: { kind: "merging", ...{ project } },
  });
  return (
    <>
      <Dialog.Title>Let Ducky merge in {name}?</Dialog.Title>
      <FormNote />
      <p>{mergingWords.does()}</p>
      <p>
        {decidesAlone} {asksOnly}
      </p>
      <ul className="merge-risks">
        {mergingWords.risks.map((risk, i) => (
          <li key={risk} className={i ? undefined : "waiting"}>
            {risk}
          </li>
        ))}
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
        You can go back to <b>You</b> at any time. {mergingWords.after}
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
