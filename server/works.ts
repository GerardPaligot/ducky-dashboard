// What a blocked agent works for: the workflow of a task, or its design before that. An open
// design is read as the workflow that it comes before, at its first step, so that one engine
// answers both.
import { type Block } from "../shared/schema/blocks.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { decisionOn } from "./decisions.ts";
import { type Stores } from "./storage/index.ts";

type Known = Pick<Stores, "designs" | "projects" | "workflows">;

const asRun = (design: Design): Run => {
  const { blocks, build, createdAt, end, projectId, restored, taskId } = design;
  return {
    ...{ id: build.requestId, projectId, taskId, title: design.title },
    ...{ createdAt, blocks, restored, next: build.workflow ?? {} },
    state: { kind: "waiting", step: "code", ...design.waits },
    dismissed: end?.kind === "stopped" || undefined,
  };
};

// The design that nobody decided about yet, or that was stopped.
function designOf({ designs, projects }: Omit<Known, "workflows">, id: string) {
  const design = designs.ofWork(id);
  const end = design && decisionOn(design, projects);
  return !end || end.kind === "stopped" ? design : undefined;
}

export function workAt(stores: Known, id: string): Run | undefined {
  const run = stores.workflows.run(id);
  if (run) return run;
  const design = designOf(stores, id);
  return design && asRun(design);
}

// Every one that can have a blocked agent.
export const worksOf = (stores: Known): Run[] => [
  ...stores.workflows.runs(),
  ...stores.designs
    .latest()
    .filter((d) => !decisionOn(d, stores.projects))
    .map(asRun),
];

export const addBlock = (
  { designs, workflows }: Known,
  id: string,
  value: Block,
) =>
  workflows.run(id)
    ? workflows.addBlock(id, value)
    : designs.addBlock(id, value);

// False when something else happened to it since `seen`.
export const changeBlock = (
  { designs, workflows }: Known,
  id: string,
  seen: Block,
  value: Block,
  // As with Resume, the owner looked at it.
  more?: Pick<Run, "restored" | "state">,
) =>
  workflows.run(id)
    ? workflows.changeBlock(id, seen, value, more)
    : designs.changeBlock(id, seen, value, !!more);
