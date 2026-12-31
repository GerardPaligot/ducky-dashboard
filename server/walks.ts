import { type Roadmap, type Step } from "../shared/schema/roadmaps.ts";
import {
  type Split,
  type SplitState,
  type WalkStep,
} from "../shared/schema/splits.ts";
import { type Stores } from "./storage/index.ts";
import { stepsOf } from "./storage/splits.ts";

// A step of a plan or of a split, with what was approved about its reviewers.
export type OneStep = WalkStep &
  Partial<Pick<Step, "chooses" | "corrects" | "rules">> &
  Pick<Split, "always" | "byHand">;

// Steps that wait for each other: a plan that the Chief of Staff proposed, or a split.
export type Walk = {
  id: string;
  projectId: string;
  runs: boolean;
  // When a step was last over.
  movedAt?: string;
  // Every step, in any state. A start can end after a stop, and still finds its step.
  steps: OneStep[];
  // The keys of those that can start now.
  due: string[];
  // Only for a split. One of its parts that ended without a change counts as merged.
  split?: true;
};

const ofRoadmap = ({ id, movedAt, projectId, state, steps }: Roadmap): Walk => {
  const runs = state.kind === "running";
  return {
    ...{ id, projectId, movedAt, steps, runs },
    due: runs ? steps.map((s) => s.key) : [],
  };
};

// In every other state, the split waits for the owner or is over.
const dueIn: {
  [K in SplitState["kind"]]?: (split: Split) => (WalkStep | undefined)[];
} = {
  research: ({ research }) => [research],
  splitting: ({ propose }) => [propose],
  whole: ({ build }) => [build],
  running: ({ parts }) => parts,
};

const ofSplit = (split: Split): Walk => {
  const { always, byHand, chooses, corrects, rules, state } = split;
  return {
    ...{ id: split.id, projectId: split.projectId, movedAt: split.movedAt },
    runs: state.kind === "running",
    steps: stepsOf(split).map((step) => ({
      ...{ ...step, always, byHand, chooses, corrects, rules },
    })),
    due: (dueIn[state.kind]?.(split) ?? []).flatMap((step) => step?.key ?? []),
    split: true,
  };
};

// Reads and changes a plan or a split in the same way.
export function createWalks({
  roadmaps,
  splits,
}: Pick<Stores, "roadmaps" | "splits">) {
  return {
    list: (): Walk[] => [
      ...roadmaps.list().map(ofRoadmap),
      ...splits.list().map(ofSplit),
    ],
    get(id: string): Walk | undefined {
      const split = splits.get(id);
      const roadmap = split ? undefined : roadmaps.get(id);
      return split ? ofSplit(split) : roadmap && ofRoadmap(roadmap);
    },
    changeStep(id: string, requestId: string, change: Partial<WalkStep>) {
      if (splits.get(id)) splits.changeStep(id, requestId, change);
      else roadmaps.changeStep(id, requestId, change);
    },
  };
}

export type Walks = ReturnType<typeof createWalks>;
