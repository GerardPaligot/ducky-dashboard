import { refineNames, settingNames } from "../../shared/setting-names.ts";
import { useId } from "react";
import { kindFor, type KindId } from "../../shared/schema/kinds.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { partLimits, refineFrom } from "../../shared/schema/splits.ts";
import { refineOf } from "../../shared/start-build.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { useKept } from "../lib/forms.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { missingBot } from "./BotChoice.tsx";
import { CreateCard } from "./Cards.tsx";
import { Choose, InEach } from "./Choose.tsx";
import { ClickNote } from "./ClickNotes.tsx";

// Whether two agents read a big task before anybody writes code, so that the owner can approve
// sub tasks. On its own for a task with many criteria, until the owner decides for this task.
export function useRefineFirst({
  project,
  profile,
  offered,
  later,
  task,
}: {
  project?: DuckyProject;
  // What the agent of the form does.
  profile?: ProfileId;
  // Whether this form starts a new agent on a task.
  offered: boolean;
  later: boolean;
  // As its service has it now, or as the owner writes it.
  task?: Pick<Task, "criteria" | "openSubtasks">;
}) {
  const { data } = useDucky();
  const [chosen, choose] = useKept<boolean | undefined>("refine", undefined);
  const refine = refineOf(data, {
    ...{ chosen, later, offered, profile, task },
    sourceId: project?.sourceId,
  });
  return {
    ...{ ...refine, later, choose },
    kinds: refine.missing.slice(0, 1).map(kindFor) as KindId[],
  };
}

export type RefineChoice = ReturnType<typeof useRefineFirst>;

// The switch, and why it is on.
export function RefineFirst({
  refine: { choose, count, later, missing, on, shown },
  create,
}: {
  refine: RefineChoice;
  create: () => void;
}) {
  const why = useId();
  if (!shown) return null;
  return (
    <section className="team design-step refine-first">
      <h3>
        <label>
          Refine first
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={on}
            disabled={later}
            title={later ? "Not with a later start." : undefined}
            aria-describedby={why}
            onChange={(e) => choose(e.target.checked)}
          />
        </label>
      </h3>
      <div id={why}>
        {count >= refineFrom && <p>This task has {count} success criteria.</p>}
        {later && count >= refineFrom && (
          <p className="muted">Not with a later start.</p>
        )}
        {on && (
          <p className="muted">
            The Assistant reads the task and the code, and asks what they do not
            say. Then the Architect proposes {partLimits.least} to{" "}
            {partLimits.most} sub tasks. Nothing starts before you approve them.
          </p>
        )}
      </div>
      {on && missing.length > 0 && (
        <CreateCard reason={missingBot(missing.slice(0, 1))} create={create} />
      )}
    </section>
  );
}

// Whether the form suggests it by itself. The switch is there in each case.
export function RefineBig({
  project: { sourceId },
  inTeam,
}: {
  project: DuckyProject;
  inTeam: boolean;
}) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  if (inTeam) return <InEach name={settingNames.refine} />;
  const form = "refining " + sourceId;
  const off = data.workflows?.refining?.some((s) => s.sourceId === sourceId);
  return (
    <>
      <Choose
        name={settingNames.refine}
        options={[
          { value: "on", name: refineNames.on },
          { value: "off", name: refineNames.off },
        ]}
        value={off ? "off" : "on"}
        choose={(value) =>
          act({ type: "refining", sourceId, on: value === "on" }, form)
        }
      />
      <ClickNote form={form} />
    </>
  );
}
