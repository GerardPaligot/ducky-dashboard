// What a blocked agent works for: the workflow of a task, or its design. An open design is read
// as its workflow at the first step, so that one engine answers both. That also counts while a
// design changes that its builder brought back: the workflow waits, and its designer can ask.
import { type Block } from "../shared/schema/blocks.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { decisionOn } from "./decisions.ts";
import { type Stores } from "./storage/index.ts";

type Known = Pick<Stores, "designs" | "projects" | "workflows">;

const asRun = ({ workflows }: Known, design: Design): Run => {
  const { blocks, build, createdAt, end, projectId, restored, taskId } = design;
  return {
    ...{ id: build.requestId, projectId, taskId, title: design.title },
    ...{ createdAt, blocks, restored, next: build.workflow ?? {} },
    state: { kind: "waiting", step: "code", ...design.waits },
    dismissed:
      end?.kind === "stopped" ||
      workflows.run(build.requestId)?.dismissed ||
      undefined,
  };
};

// The design that nobody decided about yet, or that was stopped.
function designOf({ designs, projects }: Known, id: string) {
  const design = designs.ofWork(id);
  const end = design && decisionOn(design, projects);
  return !end || end.kind === "stopped" ? design : undefined;
}

export function workAt(stores: Known, id: string): Run | undefined {
  const design = designOf(stores, id);
  return design ? asRun(stores, design) : stores.workflows.run(id);
}

// Every one that can have a blocked agent.
export const worksOf = (stores: Known): Run[] => [
  ...stores.workflows.runs(),
  ...stores.designs
    .latest()
    .filter((d) => !decisionOn(d, stores.projects))
    .map((d) => asRun(stores, d)),
];

export const addBlock = (stores: Known, id: string, value: Block) =>
  (designOf(stores, id) ? stores.designs : stores.workflows).addBlock(
    id,
    value,
  );

// False when something else happened to it since `seen`.
export const changeBlock = (
  stores: Known,
  id: string,
  seen: Block,
  value: Block,
  // As with Resume, the owner looked at it.
  more?: Pick<Run, "restored" | "state">,
) =>
  designOf(stores, id)
    ? stores.designs.changeBlock(id, seen, value, !!more)
    : stores.workflows.changeBlock(id, seen, value, more);
