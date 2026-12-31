import { chiefOf } from "../../shared/blocked.ts";
import { designJob, isOpen } from "../../shared/designs.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { stepNames } from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { designSteps } from "../../shared/state/design-steps.ts";
import { designEntry, projectFor } from "../../shared/state/work.ts";
import { needsYou, StepBot, StepRow, states } from "./Steps.tsx";

const looks = { ...states, you: needsYou };

// The steps of a task before its code: who writes the design, and who approves it.
export function DesignSteps({ design }: { design: ShownDesign }) {
  const { data } = useDucky();
  const { byLead, decides, designer } = design;
  const { approve, write } = designSteps(design);
  const sourceId = projectFor(designEntry(design), data)?.sourceId ?? "";
  const { final } = workflowOf(data.workflows?.saved, sourceId);
  const lead = isOpen(design) ? decides === "lead" : byLead;
  const chief = chiefOf(data.bots, sourceId, final);
  return (
    <>
      <StepRow title="Write the design" look={looks[write]}>
        <small>
          <StepBot by={designer.botId} use={designJob} />
        </small>
      </StepRow>
      <StepRow title="Approve the design" look={looks[approve]}>
        <small>
          {lead && !chief ? (
            "Chief of Staff"
          ) : (
            <StepBot by={lead ? chief!.id : "you"} use="design-checker" />
          )}
        </small>
      </StepRow>
    </>
  );
}

// The same with the code after them, for a task whose code did not start yet.
export const StepsToCode = ({ design }: { design: ShownDesign }) => (
  <div className="run-steps">
    <ol aria-label="Steps until the code">
      <DesignSteps design={design} />
      <StepRow
        title={stepNames.code}
        look={
          design.state.kind === "stopped"
            ? { ...states.next, label: "Not started" }
            : states.next
        }
      >
        <small>
          <StepBot by={design.builder.botId} />
        </small>
      </StepRow>
    </ol>
  </div>
);
