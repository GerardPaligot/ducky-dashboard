// A builder that says that its design cannot work: how Ducky knows it, and what the workflow
// of its task does meanwhile. `approvals.ts` brings the design back.
import { openReturn, returnLimit } from "../shared/approval.ts";
import { whyStuck } from "../shared/designs.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Design, type DesignReturn } from "../shared/schema/designs.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Turn } from "./workflows-types.ts";

// How long Ducky tries to read the last answer of a builder before its work goes on.
const readsFor = 10 * 60_000;

// What keeps a workflow at its code. With `you`, only the owner can answer its agent.
export type Back = { note: string } | { you: string; why: string };

const later = (a: Assignment, b: Assignment) =>
  Date.parse(b.createdAt) >= Date.parse(a.createdAt) ? b : a;

// The last launch or message that gave the builder something to do.
export function lastOfBuilder(
  { projects }: Pick<Stores, "projects">,
  { build }: Pick<Design, "build">,
) {
  const code = projects.assignment(build.requestId);
  return (
    code?.agentId &&
    projects
      .allAssignments()
      .filter((a) => a.existingAgentId === code.agentId)
      .reduce(later, code)
  );
}

// The message with the new version, once it is the last thing that its builder got.
export function goOf(
  { designs, projects }: Pick<Stores, "designs" | "projects">,
  run: Pick<Run, "id">,
) {
  const { returns = [] } = designs.ofWork(run.id) ?? {};
  return returns
    .flatMap((r) => (r.go && projects.assignment(r.go)) || [])
    .at(-1);
}

const isFor = (last: DesignReturn | undefined, launch: Assignment) =>
  !!last &&
  !last.settled &&
  Date.parse(last.at) >= Date.parse(launch.createdAt);

const isWorking = ({ status }: Pick<Agent, "status">) =>
  ["running", "waiting"].includes(status);

export function createReturns(
  services: Pick<Services, "orchestrators">,
  stores: Pick<Stores, "designs" | "projects" | "workflows">,
) {
  const { designs, projects, workflows } = stores;
  // What each builder last wrote, and since when nobody can read it.
  const said = new Map<string, { at: string; of: string; reason?: string }>();
  const unread = new Map<string, number>();

  // Nothing after the code was asked for yet.
  function isAtCode({ dismissed, local, next, pull, state }: Run) {
    const asked = [next.local, next.open].some(
      (step) => step && projects.publication(step.requestId),
    );
    return (
      !dismissed &&
      !pull &&
      !local?.commit &&
      !asked &&
      state.kind === "waiting"
    );
  }

  const agentOf = (
    { agentId, existingAgentId }: Assignment,
    { agents }: Catalog,
  ) => agents.find((a) => a.id === (existingAgentId ?? agentId));

  // Why an agent at rest stopped. It throws when its tool does not say what it wrote.
  async function readReason({ id, orchestrator }: Agent) {
    const { text = "" } = await services.orchestrators
      .find((o) => o.id === orchestrator)!
      .answer(id);
    return whyStuck(text);
  }

  // Why the builder stopped, as it wrote it. "unread" while its tool does not say it.
  async function reasonOf(
    design: Design,
    last: ReturnType<typeof lastOfBuilder>,
    catalog: Catalog,
    turnOf: (launch: Assignment, catalog: Catalog) => Promise<Turn>,
  ): Promise<string | undefined> {
    if (!last || isFor(design.returns?.at(-1), last)) return;
    const agent = agentOf(last, catalog);
    if (!agent || isWorking(agent)) return;
    const known = said.get(agent.id);
    // A message that it did not read yet leaves its earlier answer there.
    if (known?.at === agent.updatedAt && known.of === last.requestId)
      return known.reason;
    const turn = await turnOf(last, catalog);
    if (turn.kind !== "done" && !(turn.kind === "unsure" && turn.rested))
      return;
    try {
      const reason = await readReason(agent);
      said.set(agent.id, {
        ...{ at: agent.updatedAt, of: last.requestId, reason },
      });
      unread.delete(agent.id);
      return reason;
    } catch {
      const since = unread.get(agent.id) ?? Date.now();
      unread.set(agent.id, since);
      return Date.now() - since > readsFor ? undefined : "unread";
    }
  }

  // Whether the builder can still bring its design back.
  function canReturn({ build, end }: Design) {
    const run = workflows.run(build.requestId);
    return end?.kind === "approved" && (!run || isAtCode(run));
  }

  // Most checks find the builder at work, and its last message is slow to find.
  function isBuilding({ build }: Design, catalog: Catalog) {
    const code = projects.assignment(build.requestId);
    const agent = code && agentOf(code, catalog);
    return !!agent && isWorking(agent);
  }

  return {
    canReturn,
    // The next time that the builder brought its design back, unless Ducky knows it.
    async next(
      design: Design,
      catalog: Catalog,
      turnOf: (launch: Assignment, catalog: Catalog) => Promise<Turn>,
    ): Promise<Pick<DesignReturn, "reason" | "failed"> | undefined> {
      if (!canReturn(design) || isBuilding(design, catalog)) return;
      const launch = lastOfBuilder(stores, design);
      const reason = await reasonOf(design, launch, catalog, turnOf);
      if (!reason || reason === "unread") return;
      const tries = (design.returns ?? []).filter((r) =>
        projects.assignment(r.id),
      ).length;
      return {
        reason,
        ...(tries >= returnLimit && {
          failed: `Its design already changed ${returnLimit} times for this.`,
        }),
      };
    },
    // Whether the owner answered the builder in its own tool, after a return that nobody
    // could solve. Ducky has no launch for that, so only the agent says it.
    async isSettled(design: Design, catalog: Catalog) {
      const last = design.returns?.at(-1);
      if (!last?.failed || last.settled) return false;
      const launch = lastOfBuilder(stores, design);
      if (!launch || !isFor(last, launch)) return false;
      const agent = agentOf(launch, catalog);
      if (!agent) return false;
      return (
        isWorking(agent) ||
        readReason(agent).then(
          (reason) => !reason,
          () => false,
        )
      );
    },
    // What the work of a task does instead of its next step.
    async holds(
      work: string,
      catalog: Catalog,
      turnOf: (launch: Assignment, catalog: Catalog) => Promise<Turn>,
    ): Promise<Back | undefined> {
      const design = designs.ofWork(work);
      if (!design || !canReturn(design)) return;
      const { returns } = design;
      const open = openReturn(returns, (id) => !!projects.assignment(id));
      if (open)
        return {
          note:
            design.end?.kind === "approved" &&
            design.end.version !== open.version
              ? "Its agent gets the new version of the design."
              : "Its agent says that the design cannot work, so the design changes first.",
        };
      if (isBuilding(design, catalog)) return;
      const last = returns?.at(-1);
      const launch = lastOfBuilder(stores, design);
      if (last?.failed && launch && isFor(last, launch))
        return {
          you: `The design cannot work, and nobody changes it. ${last.failed}`,
          why: `Its agent says that the design cannot work: ${last.reason}`,
        };
      const reason = await reasonOf(design, launch, catalog, turnOf);
      return reason
        ? {
            note:
              reason === "unread"
                ? "Ducky cannot read the last answer of the agent."
                : "Its agent says that the design cannot work.",
          }
        : undefined;
    },
  };
}

export type Returns = ReturnType<typeof createReturns>;
