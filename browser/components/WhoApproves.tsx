import { chiefOf, noChief } from "../../shared/blocked.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { answererNames } from "../lib/blocked.ts";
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
  const { act, busy, error } = useWorkflowChange();
  const { by } = approverOf(sourceId, data);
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
        name="Who approves the design?"
        explain={<Explain of="approval" />}
        options={[
          { value: "you", name: answererNames.you },
          { value: "lead", name: answererNames.lead, disabled: !!cannot },
        ]}
        value={by}
        choose={(by) => {
          if (!busy) act({ type: "approving", sourceId, by });
        }}
      />
      {cannot && <small>{cannot}</small>}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </>
  );
}
