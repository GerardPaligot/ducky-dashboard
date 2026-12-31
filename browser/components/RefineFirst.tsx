import { useId } from "react";
import { botsOf } from "../../shared/bots.ts";
import { kindFor, type KindId } from "../../shared/schema/kinds.ts";
import { type ProfileId, profileOf } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  partLimits,
  refineFrom,
  splitUses,
} from "../../shared/schema/splits.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { canPlan } from "../../shared/plans.ts";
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
  const count = task?.criteria?.length ?? 0;
  const off = data.workflows?.refining?.some(
    (s) => s.sourceId === project?.sourceId,
  );
  const shown =
    offered &&
    !task?.openSubtasks &&
    !!profile &&
    profileOf(profile).edits &&
    canPlan(profile);
  const on = shown && !later && (chosen ?? (count >= refineFrom && !off));
  const bots = botsOf(data.bots, project?.sourceId);
  const missing = splitUses.filter(
    (use) => !bots.some((b) => b.kind === kindFor(use)),
  );
  return {
    ...{ shown, on, later, choose, count, missing },
    // Who reads the task first.
    name: bots.find((b) => b.kind === kindFor(splitUses[0]))?.name,
    kinds: missing.slice(0, 1).map(kindFor) as KindId[],
    reason:
      on && missing.length ? "Create the bots of the split first." : undefined,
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

const question = `Refine a task with ${refineFrom} success criteria or more first?`;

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
  if (inTeam) return <InEach name={question} />;
  const form = "refining " + sourceId;
  const off = data.workflows?.refining?.some((s) => s.sourceId === sourceId);
  return (
    <>
      <Choose
        name={question}
        options={[
          { value: "on", name: "Suggest it" },
          { value: "off", name: "Only when you turn it on" },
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
