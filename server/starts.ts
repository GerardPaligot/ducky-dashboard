import { hasStarted, isOver, withoutLeft } from "../shared/roadmaps.ts";
import {
  type Condition,
  type Plan,
  type PlanState,
} from "../shared/schema/plans.ts";
import { type OwnStart } from "../shared/schema/own-bots.ts";
import { type Corrects } from "../shared/schema/finding-kinds.ts";
import { type Chooser } from "../shared/schema/reviewer-choice.ts";
import { type ReviewRule } from "../shared/schema/rules.ts";
import { type Stores } from "./storage/index.ts";
import { createWalks, type Walk } from "./walks.ts";

// The steps that a step of a plan or of a split waits for. It says which ones, and `roadmap`
// is the ID of either.
export type StepCondition = { type: "steps"; roadmap: string; step: string };

// Of a bot with a job of the owner. What it starts for happened already.
export type OwnCondition = { type: "own" };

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
  condition: Condition | StepCondition | OwnCondition;
  // The owner asked for it again, so its prompt stays as approved.
  asApproved?: true;
  // For a step: when its reviewers are needed, as the owner approved it.
  rules?: ReviewRule[];
  corrects?: Corrects;
  chooses?: Chooser;
  // For a step: since when nothing of its plan ended. The 14 days count from here.
  idleSince?: string;
  // For a step of a split. Ducky wrote its prompt.
  split?: true;
  // For a bot with a job of the owner. Ducky wrote its prompt too.
  own?: true;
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
  condition.type === "steps" || condition.type === "own"
    ? undefined
    : createdAt;

// The agents that the owner planned alone, the steps of the plans and of the splits that did not
// start, and the starts of the bots with a job of the owner. The planner starts all of them in
// the same way.
export function createStarts({
  ownBots,
  plans,
  ...stores
}: Pick<Stores, "ownBots" | "plans" | "roadmaps" | "splits">) {
  const walks = createWalks(stores);
  // When something last ended in a plan, or in one of those that its step waits for.
  const lastMove = (all: Walk[], { movedAt = "", steps }: Walk, key: string) =>
    (
      (steps.some((s) => s.afterPlans) ? withoutLeft(steps) : []).find(
        (s) => s.key === key,
      )?.afterPlans ?? []
    )
      .flatMap(({ plan }) =>
        all.flatMap((w) => (w.topic === plan && w.movedAt) || []),
      )
      .reduce((last, at) => (at > last ? at : last), movedAt);
  const stepsIn = (all: Walk[]) =>
    all.flatMap((walk) =>
      walk.steps.flatMap(
        ({
          again,
          always,
          byHand,
          chooses,
          corrects,
          key,
          launch,
          rules = [],
          since,
          state,
        }): Start[] =>
          !walk.due.includes(key) || hasStarted(state) || isOver(state)
            ? []
            : [
                {
                  id: launch.requestId,
                  request: launch,
                  createdAt: since,
                  state: state as PlanState,
                  condition: { type: "steps", roadmap: walk.id, step: key },
                  asApproved: again,
                  ...{ always, byHand, corrects, chooses, rules },
                  split: walk.split,
                  idleSince: [lastMove(all, walk, key), since].sort()[1],
                },
              ],
      ),
    );
  const toOwn = ({
    aloneOn,
    createdAt,
    id,
    plannedAt = createdAt,
    request,
    state,
  }: OwnStart): Start[] =>
    request && state.kind === "planned"
      ? [
          {
            ...{ id, request, createdAt: plannedAt, state: state.plan },
            ...{ condition: { type: "own" }, own: true, afterOthers: true },
            taskIds: aloneOn ? [aloneOn] : undefined,
          },
        ]
      : [];
  const own = () => ownBots.starts.open().flatMap(toOwn);
  const ownOf = (id: string) => {
    const start = ownBots.starts.get(id);
    return start && toOwn(start).at(0);
  };
  const steps = () => stepsIn(walks.list());
  const get = (id: string): Start | undefined =>
    plans.get(id) ?? ownOf(id) ?? steps().find((s) => s.id === id);
  // The one that starts this agent first. With a design, that is the designer.
  const startedBy = (requestId: string): Start | undefined =>
    get(requestId) ??
    [...plans.list(), ...steps()].find(
      (s) => s.request.designer?.requestId === requestId,
    );
  // A stop can come while a tool starts the agent, so the plan may not run any more.
  const holderOf = (id: string) =>
    walks.list().find((r) => r.steps.some((s) => s.launch.requestId === id));
  return {
    list: (): Start[] => [...plans.list(), ...steps(), ...own()],
    get,
    startedBy,
    setState(id: string, state: PlanState) {
      if (ownOf(id)) return ownBots.planned(id, state);
      const holder = holderOf(id);
      if (holder) walks.changeStep(holder.id, id, { state });
      else plans.setState(id, state);
    },
    // A plan that started is over. A step goes on in its plan or its split.
    started(id: string) {
      if (ownOf(id)) return ownBots.started(id);
      const holder = holderOf(id);
      if (holder)
        walks.changeStep(holder.id, id, { state: { kind: "working" } });
      else plans.remove(id);
    },
  };
}

export type Starts = ReturnType<typeof createStarts>;
