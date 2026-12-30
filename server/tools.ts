import {
  orchestratorNames,
  provider,
  type OrchestratorId,
  type Tool,
  type ToolRef,
} from "../shared/schema/tools.ts";
import { goneTool, setToolNames, toolName } from "../shared/tool-names.ts";
import {
  OpenedTerminal,
  WithoutChat,
  type FoundTool,
  type NoChat,
} from "./orchestrators/tools.ts";
import { NotStarted } from "./refusal.ts";
import { type Services } from "./services.ts";
import { type ToolList } from "./storage/tool-list.ts";

// As for the numbers of the accounts in `quotas.ts`.
const freshFor = 55_000;
const tooOld = 5 * 60_000;

// Why a tool cannot start there until the owner changed something.
function problemOf(ref: ToolRef, why: NoChat) {
  const orchestrator = orchestratorNames[ref.orchestrator];
  const name = toolName(ref);
  switch (why) {
    case "terminal":
      return `${orchestrator} can only open ${name} in a terminal, so Ducky cannot read its answers.`;
    case "old":
      return `${name} is too old for a chat in ${orchestrator}. Update it.`;
    case "runtime":
      return `The chat of ${name} is not installed in ${orchestrator}. Open a new chat there to install it.`;
  }
}

type Answer = {
  endedAt: number;
  // Absent when it did not answer.
  tools?: FoundTool[];
  error?: unknown;
};

// The tools that each orchestrator can start, and why Ducky cannot use one.
export function createToolReader(
  { failures, orchestrators }: Pick<Services, "failures" | "orchestrators">,
  store: ToolList,
  isUsed: (id: OrchestratorId) => boolean = () => true,
) {
  const reads = new Map<
    OrchestratorId,
    { at: number; done: Promise<void> } & Partial<Answer>
  >();
  setToolNames(store.names());

  async function read(id: OrchestratorId): Promise<Answer> {
    const name = orchestratorNames[id];
    const start = Date.now();
    try {
      const found = await orchestrators.find((o) => o.id === id)!.tools();
      // Nothing can store or start another ID.
      const tools = found.filter((t) => provider.safeParse(t.id).success);
      store.save(id, tools);
      setToolNames(store.names());
      failures?.worked(name, "tools");
      return { tools, endedAt: Date.now() };
    } catch (error) {
      failures?.failed(name, "tools", error, Date.now() - start);
      return { error, endedAt: Date.now() };
    }
  }

  // Never rejects. Callers at the same time share one read.
  function refresh(id: OrchestratorId, now = false): Promise<void> {
    const last = reads.get(id);
    if (last && !now && Math.abs(Date.now() - last.at) < freshFor)
      return last.done;
    const at = Date.now();
    const done = read(id).then((answer) => {
      // A later read can have ended first.
      if (reads.get(id)?.at === at) reads.set(id, { at, done, ...answer });
    });
    // Until it ends, the last answer counts.
    reads.set(id, { ...last, at, done });
    return done;
  }

  // At once, without a command. Undefined when the tool can start, and when nobody knows:
  // an orchestrator that is silent says nothing about its tools.
  function missing(ref: ToolRef): string | undefined {
    const { tools } = reads.get(ref.orchestrator) ?? {};
    const tool = tools?.find((t) => t.id === ref.provider);
    if (!tools || tool?.unread) return;
    if (!tool) return goneTool(ref);
    const why = store.problem(ref);
    return why && problemOf(ref, why);
  }

  return {
    missing,
    // The last list has it, and says what it is.
    offers: ({ orchestrator, provider }: ToolRef) =>
      !!reads
        .get(orchestrator)
        ?.tools?.some((t) => t.id === provider && !t.unread),
    refresh: (id: OrchestratorId) => refresh(id),
    async list(orchestrator: OrchestratorId): Promise<Tool[]> {
      // After a failure, the owner can try again at once.
      await refresh(orchestrator, !!reads.get(orchestrator)?.error);
      const { error, tools } = reads.get(orchestrator)!;
      if (!tools) throw error;
      return tools.map(({ id, name, unread }) => ({
        ...{ id, name, ...(unread && { unread }) },
        problem: missing({ orchestrator, provider: id }),
      }));
    },
    // Before the starts of a check, as in `quotas.ts`.
    async ready() {
      await Promise.all(
        orchestrators
          .filter(({ id }) => isUsed(id))
          .map(async ({ id }) => {
            const { endedAt = -Infinity } = reads.get(id) ?? {};
            const isRecent = Math.abs(Date.now() - endedAt) < tooOld;
            const done = refresh(id);
            if (!isRecent) await done;
          }),
      );
    },
    // What a start that failed says about its tool.
    learnFrom(ref: ToolRef, problem: unknown) {
      if (!(
        problem instanceof WithoutChat || problem instanceof OpenedTerminal
      ))
        return;
      if (problem.why) store.setProblem(ref, toolName(ref), problem.why);
    },
    // Forgets what Ducky learned, and asks again.
    async again(ref: ToolRef) {
      if (store.problem(ref)) store.setProblem(ref, toolName(ref), null);
      await refresh(ref.orchestrator, true);
    },
  };
}

export type ToolReader = ReturnType<typeof createToolReader>;

// What to tell the owner about a start that failed. The adapter does not know the name of
// the tool.
export function explained(
  tools: ToolReader | undefined,
  ref: ToolRef,
  problem: NotStarted,
) {
  const why = problem instanceof WithoutChat && tools?.missing(ref);
  return why ? new NotStarted(why, problem.temporary) : problem;
}
