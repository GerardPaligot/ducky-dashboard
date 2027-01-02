import { startsAllReviewers } from "../../shared/state/workflow-words.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { chiefOf } from "../../shared/blocked.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import {
  chooserNames,
  chooserQuestion,
  noChooser,
} from "../../shared/reviewer-choice.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";

// Who chooses which reviewers of a project a task needs.
export function WhoChooses({
  project: { sourceId },
  final,
  inTeam,
}: {
  project: DuckyProject;
  final?: string;
  inTeam: boolean;
}) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  const form = "chooses " + sourceId;
  const { chooses = "all", ...place } = reviewPlaceOf(
    data.workflows?.places,
    sourceId,
  );
  const cannot = !inTeam && !chiefOf(data.bots, sourceId, final);
  const note = inTeam ? startsAllReviewers : cannot ? noChooser : undefined;
  return (
    <>
      <Choose
        name={chooserQuestion}
        explain={<Explain of="chooses" />}
        options={[
          { value: "all", name: chooserNames.all },
          { value: "lead", name: chooserNames.lead, disabled: cannot },
        ]}
        value={chooses}
        choose={(value) => {
          // Nothing is stored for the usual choice.
          const lead = value === "lead" && { chooses: value };
          act({ type: "place", ...place, ...lead }, form);
        }}
      />
      {note && <small>{note}</small>}
      <ClickNote form={form} />
    </>
  );
}
