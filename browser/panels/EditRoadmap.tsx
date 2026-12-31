import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useKept } from "../lib/forms.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Plus, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  inOrder,
  isOver,
  nameOf,
  stepUse,
  stepUses,
  topicOf,
  withoutStep,
} from "../../shared/roadmaps.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import {
  reasonLimit,
  type After,
  type AfterPlans,
  type ShownRoadmap,
  type ShownStep,
  type Until,
} from "../../shared/schema/roadmaps.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { designerAt, workflowOf } from "../../shared/workflows-bots.ts";
import { canFollow, whyNoCodeWait } from "../../shared/workflows-steps.ts";
import { detailsOf } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import {
  awaitable,
  earlierSteps,
  opensLate,
  opensLateNote,
  otherSteps,
  stacksIn,
  type Between,
} from "../../shared/state/steps.ts";

type Props = { id: string };

type Draft = Pick<
  ShownStep,
  | "key"
  | "title"
  | "reason"
  | "taskId"
  | "botId"
  | "use"
  | "direction"
  | "after"
  | "afterPlans"
  | "without"
>;

function EditRoadmap({ id }: Props) {
  const { data } = useDucky();
  // The version that the form changes.
  const [opened] = useState(() => data.roadmaps?.find((r) => r.id === id));
  return opened ? (
    <Form opened={opened} />
  ) : (
    <Dialog.Title>This plan is gone</Dialog.Title>
  );
}

const pick = (step: Draft) => {
  const { key, botId, use, direction, after, afterPlans, without } = step;
  return {
    ...{ key, botId, use, after },
    // Ducky keeps the waits for other plans when a page does not name them.
    afterPlans: afterPlans ?? [],
    direction: direction.trim(),
    without: without?.trim(),
  };
};

function Form({ opened }: { opened: ShownRoadmap }) {
  const { close, data } = useDucky();
  const { id, projectId, message, version } = opened;
  const { act, off } = useRoadmapChange(id, { kind: "editRoadmap", id });
  const [first] = useState((): Draft[] => inOrder(opened.steps));
  const [steps, setSteps] = useKept("steps", first);
  const [sends, setSends] = useKept("sends", !!message);
  const [said, setSaid] = useKept("said", "", { text: true });
  const status = useRef<HTMLParagraphElement>(null);
  const project = data.projects?.find((p) => p.id === projectId);
  const team = botsOf(data.bots, project?.sourceId).filter(
    (b) => stepUses(b.kind).length,
  );
  const now = data.roadmaps?.find((r) => r.id === id);
  const designer =
    project &&
    designerAt(workflowOf(data.workflows?.saved, project.sourceId), data.bots);
  const { places, saved } = data.workflows ?? {};
  const noCodeWait =
    project &&
    whyNoCodeWait(project, {
      inDucky: reviewPlaceOf(places, project.sourceId).in === "ducky",
      ...{ bots: data.bots, workflows: saved },
    });
  const unsaid = steps.some(
    (s) => s.without !== undefined && !s.without.trim(),
  );
  const stale = now?.version !== version || now.state.kind !== "proposed";
  const earlier = earlierSteps(opened, data);
  const others = otherSteps(opened, data);
  const edited =
    sends !== !!message ||
    JSON.stringify(steps.map(pick)) !== JSON.stringify(first.map(pick));
  const edit = (key: string, part: Partial<Draft>) =>
    setSteps(steps.map((s) => (s.key === key ? { ...s, ...part } : s)));
  // Each keeps the number of its place, which a removal changes.
  const numberOf = (key: string) => steps.findIndex((s) => s.key === key) + 1;
  return (
    <>
      <Dialog.Title>Change the plan</Dialog.Title>
      <FormNote />
      <p>
        Nothing starts when you save. The card then shows the new version, and
        you approve it there.
      </p>
      <p role="status" tabIndex={-1} ref={status} className="muted">
        {said}
      </p>
      <fieldset className="edit-steps">
        {steps.map((step) => (
          <StepFields
            key={step.key}
            step={step}
            number={numberOf(step.key)}
            team={team}
            bots={data.bots ?? []}
            steps={steps}
            earlier={earlier}
            others={others}
            designer={designer}
            noCodeWait={noCodeWait}
            stacks={stacksIn(project?.sourceId, data)}
            edit={(part) => edit(step.key, part)}
            remove={() => {
              setSteps(withoutStep(steps, step.key));
              setSaid(
                `“${step.title}” is removed. What waited for it now waits for what it waited for.`,
              );
              status.current?.focus();
            }}
          />
        ))}
        {message && (
          <label className="related-option">
            <input
              type="checkbox"
              checked={sends}
              onChange={(e) => setSends(e.target.checked)}
            />
            Send the message to “{message.title}” when I approve
          </label>
        )}
      </fieldset>
      {stale && (
        <p role="alert" className="failed">
          This plan changed while this form was open. Close the form, then look
          at the new version.
        </p>
      )}
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          disabled={stale || !edited || unsaid}
          onClick={() =>
            act({
              type: "edit",
              ...{ id, version },
              steps: steps.map(pick),
              message: sends,
            })
          }
        >
          Save changes
        </ActButton>
      </div>
    </>
  );
}

function StepFields({
  step,
  number,
  team,
  bots,
  steps,
  earlier,
  others,
  designer,
  noCodeWait,
  stacks,
  edit,
  remove,
}: {
  step: Draft;
  number: number;
  // Who can do a step.
  team: Bot[];
  // Every bot, also those that cannot do one any more.
  bots: Bot[];
  steps: Draft[];
  earlier: Pick<ShownStep, "key" | "state" | "title" | "use">[];
  // The steps of the other plans that run.
  others: Between[];
  // Who designs each task of the project first.
  designer?: Bot;
  // Why no step of the project can wait for code that is not merged yet.
  noCodeWait?: string;
  // Its pull requests open on top of each other.
  stacks: boolean;
  edit: (part: Partial<Draft>) => void;
  remove: () => void;
}) {
  const { after, afterPlans = [], botId, use, direction } = step;
  const { reason, taskId, title, without } = step;
  const old = bots.find((b) => b.id === botId);
  const mate = team.find((b) => b.id === botId);
  // What it had stays a choice, also when the bot is of another kind now.
  const uses = mate
    ? [...new Set([...(use ? [use] : []), ...stepUses(mate.kind)])]
    : [];
  // What the save gives it when it says nothing.
  const doing = mate && stepUse(mate.kind, use);
  const name = (key: string) => {
    const at = steps.findIndex((s) => s.key === key);
    const { title } = steps[at] ?? earlier.find((s) => s.key === key) ?? {};
    return (
      (at < 0 ? "" : `Step ${at + 1} · `) + (title ?? "A step that is gone")
    );
  };
  const free = [
    ...awaitable(step, steps),
    ...earlier.filter((s) => !after.some((a) => a.step === s.key)),
  ].map((s) => s.key);
  // Some teammates write no code, so there is nothing to merge.
  const canMerge = (key: string) => {
    const does = [...steps, ...earlier].find((s) => s.key === key)?.use;
    return !does || profileOf(does).edits;
  };
  const change = (at: number, part: Partial<After[number]>) =>
    edit({ after: after.map((a, i) => (i === at ? { ...a, ...part } : a)) });
  return (
    <fieldset>
      <legend>
        Step {number} · {title}
      </legend>
      <small>{reason}</small>
      <label>
        Teammate
        <select
          value={botId}
          onChange={(e) => {
            const next = team.find((b) => b.id === e.target.value)!;
            edit({ botId: next.id, use: stepUse(next.kind, use) });
          }}
        >
          {!team.some((b) => b.id === botId) && (
            <option value={botId} disabled>
              {old ? `${old.name} cannot do this step` : "No longer available"}
            </option>
          )}
          {team.map((b) => (
            <option key={b.id} value={b.id}>
              {[b.name, ...detailsOf(b)].join(" · ")}
            </option>
          ))}
        </select>
      </label>
      {uses.length > 1 && (
        <label>
          What it does
          <select
            value={use}
            onChange={(e) => edit({ use: e.target.value as ProfileId })}
          >
            {uses.map((id) => (
              <option key={id} value={id}>
                {profileOf(id).use}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Direction (optional)
        <textarea
          value={direction}
          maxLength={instructionLimit.project}
          onChange={(e) => edit({ direction: e.target.value })}
        />
      </label>
      {designer && doing && canFollow({ profile: doing, taskId }) && (
        <>
          <label className="related-option">
            <input
              type="checkbox"
              checked={without === undefined}
              onChange={(e) =>
                edit({ without: e.target.checked ? undefined : "" })
              }
            />
            {designer.name} designs it first
          </label>
          {without !== undefined && (
            <label>
              Why does it need no design?
              <textarea
                value={without}
                maxLength={reasonLimit}
                onChange={(e) => edit({ without: e.target.value })}
              />
            </label>
          )}
        </>
      )}
      <div className="step-waits" role="group" aria-label="What it waits for">
        <small>
          {after.length || afterPlans.length
            ? "It starts when all of this is done:"
            : "It starts at once."}
        </small>
        {after.map(({ step: other, until }, i) => (
          <div key={other}>
            <select
              aria-label="Step to wait for"
              value={other}
              onChange={(e) => change(i, { step: e.target.value })}
            >
              {[other, ...free].map((key) => (
                <option key={key} value={key}>
                  {name(key)}
                </option>
              ))}
            </select>
            <UntilField
              until={until}
              canMerge={canMerge(other)}
              noCodeWait={noCodeWait}
              change={(until) => change(i, { until })}
            />
            <button
              className="secondary"
              aria-label={`Do not wait for ${name(other)}`}
              onClick={() => edit({ after: after.filter((_, at) => at !== i) })}
            >
              <X />
            </button>
          </div>
        ))}
        <OtherWaits {...{ afterPlans, noCodeWait, others, edit }} />
        {opensLate(after, [...steps, ...earlier], stacks) && (
          <small>{opensLateNote}</small>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {free.length > 0 && (
          <button
            className="secondary"
            aria-label={`Wait for a step before step ${number}`}
            onClick={() =>
              edit({ after: [...after, { step: free[0], until: "finished" }] })
            }
          >
            <Plus />
            Wait for a step
          </button>
        )}
        {freeOf(others, afterPlans).length > 0 && (
          <button
            className="secondary"
            aria-label={`Wait for another plan before step ${number}`}
            onClick={() => {
              const [first] = freeOf(others, afterPlans);
              edit({
                afterPlans: [
                  ...afterPlans,
                  { ...keyOf(first), until: "finished" },
                ],
              });
            }}
          >
            <Plus />
            Wait for another plan
          </button>
        )}
        <button
          className="secondary"
          aria-label={`Remove step ${number}`}
          disabled={steps.length === 1}
          title={
            steps.length === 1
              ? "A plan has at least one step. Refuse it instead."
              : undefined
          }
          onClick={remove}
        >
          <Trash2 />
          Remove
        </button>
      </div>
    </fieldset>
  );
}

const keyOf = ({ plan, step }: Between) => ({
  ...{ plan: topicOf(plan), step: step.key },
});

const idOf = ({ plan, step }: { plan: string; step: string }) =>
  plan + "/" + step;

// Those that it does not wait for yet.
const freeOf = (others: Between[], waits: AfterPlans) =>
  others.filter(
    (o) =>
      !isOver(o.step.state) && !waits.some((w) => idOf(w) === idOf(keyOf(o))),
  );

// The waits for steps of other plans.
function OtherWaits({
  afterPlans,
  noCodeWait,
  others,
  edit,
}: {
  afterPlans: AfterPlans;
  noCodeWait?: string;
  others: Between[];
  edit: (part: Partial<Draft>) => void;
}) {
  const find = (id: string) => others.find((o) => idOf(keyOf(o)) === id);
  const canMerge = (id: string) => {
    const does = find(id)?.step.use;
    return !does || profileOf(does).edits;
  };
  const name = (id: string) => {
    const found = find(id);
    return found
      ? `${found.step.title} (${nameOf(found.plan)})`
      : "A step that is gone";
  };
  const change = (at: number, part: Partial<AfterPlans[number]>) =>
    edit({
      afterPlans: afterPlans.map((a, i) => (i === at ? { ...a, ...part } : a)),
    });
  return afterPlans.map((wait, i) => {
    const id = idOf(wait);
    return (
      <div key={id}>
        <select
          aria-label="Step of another plan to wait for"
          value={id}
          onChange={(e) => change(i, keyOf(find(e.target.value)!))}
        >
          {[id, ...freeOf(others, afterPlans).map((o) => idOf(keyOf(o)))].map(
            (key) => (
              <option key={key} value={key}>
                {name(key)}
              </option>
            ),
          )}
        </select>
        <UntilField
          until={wait.until}
          canMerge={canMerge(id)}
          noCodeWait={noCodeWait}
          change={(until) => change(i, { until })}
        />
        <button
          className="secondary"
          aria-label={`Do not wait for ${name(id)}`}
          onClick={() =>
            edit({ afterPlans: afterPlans.filter((_, at) => at !== i) })
          }
        >
          <X />
        </button>
      </div>
    );
  });
}

function UntilField({
  until,
  canMerge,
  noCodeWait,
  change,
}: {
  until: Until;
  canMerge: boolean;
  noCodeWait?: string;
  change: (until: Until) => void;
}) {
  return (
    <select
      aria-label="Until"
      value={until}
      onChange={(e) => change(e.target.value as Until)}
    >
      <option value="finished">Its agent finishes</option>
      <option
        value="code"
        disabled={!!noCodeWait || !canMerge}
        title={
          noCodeWait ?? (canMerge ? undefined : "Its teammate writes no code.")
        }
      >
        Its code is ready
      </option>
      <option value="merged" disabled={!canMerge}>
        Its pull request is merged
      </option>
    </select>
  );
}

export const editRoadmap: Popup<Props> = {
  className: "project-form launch-form",
  form: ({ id }) => "edit:" + id,
  Content: EditRoadmap,
};
