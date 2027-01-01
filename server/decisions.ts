import { openReturn } from "../shared/approval.ts";
import { approverOf } from "../shared/workflows-deciders.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Projects } from "./services.ts";
import { type Stores } from "./storage/index.ts";

type Launches = Pick<Projects, "assignment">;

const startedIn = (projects: Launches) => (requestId: string) =>
  !!projects.assignment(requestId);

// The time that the builder brought the design back, while the approved text is still the
// one that cannot work.
export function returning(
  { end, returns }: Pick<Design, "end" | "returns">,
  projects: Launches,
) {
  const last = openReturn(returns, startedIn(projects));
  return last && end?.kind === "approved" && end.version === last.version
    ? last
    : undefined;
}

// How the design step ended. A crash can come between a decision and the start of the
// builder, and then nobody decided. Nobody did either about a design that came back.
export const decisionOn = (design: Design, projects: Launches) =>
  design.end?.kind === "stopped" ||
  (projects.assignment(design.build.requestId) && !returning(design, projects))
    ? design.end
    : undefined;

// The designs of the linked projects that nobody decided about.
export function undecided({
  designs,
  projects,
}: Pick<Stores, "designs" | "projects">) {
  const linked = new Set(projects.list().map((p) => p.id));
  return designs
    .latest()
    .filter((d) => linked.has(d.projectId) && !decisionOn(d, projects));
}

// The same, as what tells who works on a task reads them.
export const waitingDesigns = (stores: Pick<Stores, "designs" | "projects">) =>
  undecided(stores).map(({ build, id, taskId }) => ({
    ...{ id, taskId, builder: { requestId: build.requestId } },
  }));

// A design for the page, without what only Ducky needs.
export const shownPart = ({
  build: _,
  always: __,
  bots: ___,
  byHand: ____,
  chooses: _____,
  corrects: ______,
  direction: _______,
  early: ________,
  end: _________,
  hold: __________,
  opinions: ___________,
  restored: ____________,
  rules: _____________,
  waits: ______________,
  ...rest
}: Design) => rest;

// Whether the Chief of Staff decides about this design now, at once or after the time of the
// owner.
export function leadsDesign(
  stores: Parameters<typeof approverIn>[0],
  design: Pick<Design, "later"> | undefined,
  sourceId: string,
) {
  const { by } = approverIn(stores, sourceId);
  return by === "lead" || (by === "later" && !!design?.later?.passed);
}

// Who approves the designs of a checkout now.
export const approverIn = (
  { bots, checks, workflows }: Pick<Stores, "bots" | "checks" | "workflows">,
  sourceId: string,
) =>
  approverOf(sourceId, {
    bots: bots.list(),
    workflows: {
      ...{ saved: workflows.list(), runs: [] },
      approving: checks.approving(),
    },
  });
