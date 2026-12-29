import { type Bot } from "../../shared/schema/bots.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import { coveredBy } from "../lib/coveredParts.ts";

// Says that the Architect can do the work of other reviewers of this workflow. They stay
// there until the owner clicks.
export function CoveredParts({
  bots,
  workflow,
  take,
}: {
  bots: Bot[];
  workflow: Workflow;
  // Gets the reviewers that stay.
  take: (left: string[]) => void;
}) {
  const covered = coveredBy(workflow, bots);
  if (!covered) return null;
  const { button, left, text } = covered;
  return (
    <p className="covered-parts">
      {text}{" "}
      <button className="secondary" onClick={() => take(left)}>
        {button}
      </button>
    </p>
  );
}
