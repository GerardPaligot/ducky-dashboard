import { asksOnly } from "../../shared/asking.ts";
import { changeLimit } from "../../shared/approval.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { answererNames } from "../lib/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

// Who approves the designs of a project, and why when the owner did not choose.
export function WhoApproves({
  project: { sourceId },
  final,
}: {
  project: DuckyProject;
  final?: string;
}) {
  const { data } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const { by, why } = approverOf(sourceId, data);
  const chief = chiefOf(data.bots, sourceId, final);
  const { on } = workflowOf(data.workflows?.saved, sourceId);
  return (
    <>
      <label>
        Who approves the design?
        <select
          value={by}
          // The Chief of Staff answers nothing while the workflow is off.
          disabled={by === "you" && !(chief && on)}
          onChange={(e) => {
            const by = e.target.value as "you" | "lead";
            if (!busy) act({ type: "approving", sourceId, by });
          }}
        >
          {Object.entries(answererNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <small>
        {why}{" "}
        {by === "lead" &&
          `It reads the task, the design and its code. Then it approves, asks for changes at most ${changeLimit} times, or asks you. ${asksOnly} You can approve or stop a design at any time.`}
      </small>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </>
  );
}
