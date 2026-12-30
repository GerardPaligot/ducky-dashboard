import { hasStarted, isOver } from "../shared/roadmaps.ts";
import {
  type Condition,
  type Plan,
  type PlanState,
} from "../shared/schema/plans.ts";
import { type Corrects } from "../shared/schema/finding-kinds.ts";
import { type Chooser } from "../shared/schema/reviewer-choice.ts";
import { type ReviewRule } from "../shared/schema/rules.ts";
import { type Stores } from "./storage/index.ts";

// The steps that a step of a roadmap waits for. Its roadmap says which ones.
export type StepCondition = { type: "steps"; roadmap: string; step: string };

// One start that needs no click any more.
export type Start = Pick<
  Plan,
  | "id"
  | "request"
  | "always"
  | "byHand"
  | "createdAt"
  | "awaitedIn"
  | "afterOthers"
  | "taskIds"
> & {
  // One that is planned alone can also wait for its owner.
  state: PlanState;
  condition: Condition | StepCondition;
  // The owner asked for it again, so its prompt stays as approved.
  asApproved?: true;
  // For a step: when its reviewers are needed, as the owner approved it.
  rules?: ReviewRule[];
  corrects?: Corrects;
  chooses?: Chooser;
  // For a step: since when nothing of its plan ended. The 14 days count from here.
  idleSince?: string;
};

// What was approved about the reviewers, for the launch.
export const howReviewed = ({
  always,
  byHand,
  chooses,
  corrects,
  rules,
}: Pick<Start, "always" | "byHand" | "chooses" | "corrects" | "rules">) => ({
  ...{ always, byHand, chooses, corrects, rules },
});

// When the owner planned it, for one that is alone.
export const aloneAt = ({ condition, createdAt }: Start) =>
  condition.type === "steps" ? undefined : createdAt;

// The agents that the owner planned alone, and the steps of the running roadmaps that did
// not start. The planner starts both in the same way.
export function createStarts({
  plans,
  roadmaps,
}: Pick<Stores, "plans" | "roadmaps">) {
  const steps = () =>
    roadmaps.list().flatMap(({ id: roadmap, movedAt = "", state, steps }) =>
      state.kind !== "running"
        ? []
        : steps.flatMap(
            ({
              again,
              chooses,
              corrects,
              key,
              launch,
              rules = [],
              since,
              state,
            }): Start[] =>
              hasStarted(state) || isOver(state)
                ? []
                : [
                    {
                      id: launch.requestId,
                      request: launch,
                      createdAt: since,
                      state: state as PlanState,
                      condition: { type: "steps", roadmap, step: key },
                      asApproved: again,
                      ...{ rules, corrects, chooses },
                      idleSince: movedAt > since ? movedAt : since,
                    },
                  ],
          ),
    );
  const get = (id: string): Start | undefined =>
    plans.get(id) ?? steps().find((s) => s.id === id);
  // The one that starts this agent first. With a design, that is the designer.
  const startedBy = (requestId: string): Start | undefined =>
    get(requestId) ??
    [...plans.list(), ...steps()].find(
      (s) => s.request.designer?.requestId === requestId,
    );
  // A stop can come while a tool starts the agent, so the plan may not run any more.
  const holderOf = (id: string) =>
    roadmaps.list().find((r) => r.steps.some((s) => s.launch.requestId === id));
  return {
    list: (): Start[] => [...plans.list(), ...steps()],
    get,
    startedBy,
    setState(id: string, state: PlanState) {
      const holder = holderOf(id);
      if (holder) roadmaps.changeStep(holder.id, id, { state });
      else plans.setState(id, state);
    },
    // A plan that started is over. A step goes on in its roadmap.
    started(id: string) {
      const holder = holderOf(id);
      if (holder)
        roadmaps.changeStep(holder.id, id, { state: { kind: "working" } });
      else plans.remove(id);
    },
  };
}

export type Starts = ReturnType<typeof createStarts>;
