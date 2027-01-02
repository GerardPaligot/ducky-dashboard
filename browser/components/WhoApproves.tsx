import { settingNames } from "../../shared/setting-names.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { chiefOf, noChief } from "../../shared/blocked.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { answererNames } from "../../shared/state/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";

// Who approves the designs of a project.
export function WhoApproves({
  project: { sourceId },
  final,
}: {
  project: DuckyProject;
  final?: string;
}) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  const form = "approves " + sourceId;
  const { by, why: laterText } = approverOf(sourceId, data);
  const chief = chiefOf(data.bots, sourceId, final);
  const { on } = workflowOf(data.workflows?.saved, sourceId);
  // The Chief of Staff answers nothing while the workflow is off.
  const cannot = !chief
    ? noChief
    : !on
      ? "The workflow is off, so you approve."
      : undefined;
  return (
    <>
      <Choose
        name={settingNames.design}
        explain={<Explain of="approval" />}
        options={[
          { value: "you", name: answererNames.you },
          {
            ...{ value: "later", name: answererNames.later },
            disabled: !!cannot,
          },
          { value: "lead", name: answererNames.lead, disabled: !!cannot },
        ]}
        value={by}
        choose={(by) => act({ type: "approving", sourceId, by }, form)}
      />
      {by === "later" && <small>{laterText}</small>}
      {cannot && <small>{cannot}</small>}
      <ClickNote form={form} />
    </>
  );
}
