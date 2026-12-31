import {
  orchestratorNames,
  provider,
  type OrchestratorId,
  type Tool,
  type ToolRef,
} from "../shared/schema/tools.ts";
import { agentOn, type ComputerId } from "../shared/places.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { goneTool, setToolNames, toolName } from "../shared/tool-names.ts";
import {
  OpenedTerminal,
  WithoutChat,
  type FoundSkill,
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

// How a start on another computer calls its account when it has none.
export const usualAccount = "active";

// Where a start is, and what it is for.
export type Where = {
  computer?: ComputerId;
  profile?: ProfileId;
  // The first folder of its project.
  sourceId?: string;
  // The account of the start, and the name of its bot. Without an account, nothing says if one
  // is missing.
  account?: string;
  bot?: string;
};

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
  // The other computers where a project is, with each tool that is on there.
  elsewhere: () => { id: OrchestratorId; computer: ComputerId }[] = () => [],
  nameOf: (computer: ComputerId) => string = () => "another computer",
) {
  // By the tool, and by its computer when that is not this Mac.
  const reads = new Map<
    string,
    { at: number; done: Promise<void> } & Partial<Answer>
  >();
  const keyOf = (id: OrchestratorId, computer?: ComputerId) =>
    computer ? agentOn(computer, id) : id;
  const lastRead = (id: OrchestratorId, computer?: ComputerId) =>
    reads.get(keyOf(id, computer));
  const find = (id: OrchestratorId) => orchestrators.find((o) => o.id === id)!;
  setToolNames(store.names());

  async function read(
    id: OrchestratorId,
    computer?: ComputerId,
  ): Promise<Answer> {
    const name = orchestratorNames[id];
    const start = Date.now();
    try {
      const found = await find(id).tools(computer);
      // Nothing can store or start another ID.
      const tools = found.filter((t) => provider.safeParse(t.id).success);
      store.save(id, tools, computer);
      setToolNames(store.names());
      if (!computer) failures?.worked(name, "tools");
      return { tools, endedAt: Date.now() };
    } catch (error) {
      // The state of another computer says it, and it can be off for a whole night.
      if (!computer) failures?.failed(name, "tools", error, Date.now() - start);
      return { error, endedAt: Date.now() };
    }
  }

  // Never rejects. Callers at the same time share one read.
  function refresh(
    id: OrchestratorId,
    now = false,
    computer?: ComputerId,
  ): Promise<void> {
    const key = keyOf(id, computer);
    const last = reads.get(key);
    if (last && !now && Math.abs(Date.now() - last.at) < freshFor)
      return last.done;
    const at = Date.now();
    const done = read(id, computer).then((answer) => {
      // A later read can have ended first.
      if (reads.get(key)?.at === at) reads.set(key, { at, done, ...answer });
    });
    // Until it ends, the last answer counts.
    reads.set(key, { ...last, at, done });
    return done;
  }

  // Why the account of a start was not there at the last look.
  const accounts = new Map<string, { at: number; reason: string }>();
  const accountKey = (
    { orchestrator, provider }: ToolRef,
    { account, bot, computer }: Where,
  ) => JSON.stringify([orchestrator, provider, computer, account, bot]);
  // Only what is known now, so that the start itself looks again after some minutes.
  const recent = (known?: { at: number; reason?: string }) =>
    known && Date.now() - known.at < tooOld ? known.reason : undefined;

  // At once, without a command. Undefined when the tool can start, and when nobody knows:
  // an orchestrator that is silent says nothing about its tools.
  const missing = (ref: ToolRef, where: Where = {}) =>
    whyMissing(ref, where)?.reason;

  function whyMissing(
    ref: ToolRef,
    where: Where,
  ): { reason: string; account?: true } | undefined {
    const { account, computer } = where;
    const { tools } = lastRead(ref.orchestrator, computer) ?? {};
    const tool = tools?.find((t) => t.id === ref.provider);
    const why = store.problem(ref, computer);
    const reason =
      !tools || tool?.unread
        ? undefined
        : tool
          ? why && problemOf(ref, why)
          : goneTool(ref);
    if (!computer) return reason ? { reason } : undefined;
    if (reason) return { reason: `On ${nameOf(computer)}: ${reason}` };
    const skill = recent(skills.get(skillKey(ref, where)));
    if (skill) return { reason: skill };
    const lost = account && recent(accounts.get(accountKey(ref, where)));
    return lost ? { reason: lost, account: true } : undefined;
  }

  // Why the skills of a start were not there at the last look.
  const skills = new Map<string, { at: number; reason?: string }>();
  const skillKey = (
    { orchestrator, provider }: ToolRef,
    { account, computer, profile, sourceId }: Where,
  ) =>
    JSON.stringify([
      ...[orchestrator, provider, computer, profile, sourceId],
      // Each account can have its own skills.
      account,
    ]);

  // Why this start misses a skill on another computer. Nobody sees the skills there, and an
  // agent without its skill does other work than the owner asked for. Rejects when nobody can
  // tell now.
  async function lacking(
    ref: ToolRef & { account?: string },
    where: Where & { computer: ComputerId; root: string; skills: string[] },
  ): Promise<string | undefined> {
    const { computer, root, skills: names } = where;
    const key = skillKey(ref, where);
    const known = skills.get(key);
    if (!names.length) return;
    // The owner perhaps installed it since, so only a good answer is not asked again.
    if (known && !known.reason && Date.now() - known.at < tooOld) return;
    const { account, orchestrator, provider } = ref;
    const found = await find(orchestrator).skills!(
      { provider, account, root, names },
      computer,
    );
    const those = (state: FoundSkill) =>
      names.filter((_, i) => found[i] === state);
    const absent = those("missing");
    const off = those("off");
    if (found.includes("unknown"))
      failures?.note(
        `${orchestratorNames[orchestrator]} · nobody can tell if ${toolName(ref)} has a skill on another computer`,
      );
    const lacks = `${toolName(ref)} does not have the skill`;
    const reason =
      [
        absent.length &&
          `${lacks} ${absent.join(" and ")} on ${nameOf(computer)}. Install it there.`,
        ...off.map(
          (skill) =>
            `${lacks} ${skill} on ${nameOf(computer)}, because the plugin ${skill.split(":")[0]} is turned off. Turn it on there.`,
        ),
      ]
        .filter(Boolean)
        .join(" ") || undefined;
    skills.set(key, { at: Date.now(), reason });
    return reason;
  }

  return {
    lacking,
    missing,
    // Whether `missing` is about the account.
    lacksAccount: (ref: ToolRef, where: Where) =>
      !!whyMissing(ref, where)?.account,
    // What a start found there. Without a reason, its account is there.
    learnAccount(
      ref: ToolRef,
      where: Where & { computer: ComputerId },
      reason?: string,
    ) {
      // A start without an account uses the usual one there.
      const key = accountKey(ref, {
        ...where,
        account: where.account ?? usualAccount,
      });
      if (reason) accounts.set(key, { at: Date.now(), reason });
      else accounts.delete(key);
    },
    // The last list has it, and says what it is.
    offers: ({ orchestrator, provider }: ToolRef, computer?: ComputerId) =>
      !!lastRead(orchestrator, computer)?.tools?.some(
        (t) => t.id === provider && !t.unread,
      ),
    refresh: (id: OrchestratorId, computer?: ComputerId) =>
      refresh(id, false, computer),
    async list(
      orchestrator: OrchestratorId,
      computer?: ComputerId,
    ): Promise<Tool[]> {
      // After a failure, the owner can try again at once.
      const failed = !!lastRead(orchestrator, computer)?.error;
      await refresh(orchestrator, failed, computer);
      const { error, tools } = lastRead(orchestrator, computer)!;
      if (!tools) throw error;
      return tools.map(({ id, name, unread }) => ({
        ...{ id, name, ...(unread && { unread }) },
        problem: missing({ orchestrator, provider: id }, { computer }),
      }));
    },
    // Before the starts of a check, as in `quotas.ts`.
    async ready() {
      // Nothing waits for another computer. Its starts read the list themselves.
      for (const { id, computer } of elsewhere())
        void refresh(id, false, computer);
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
    learnFrom(ref: ToolRef & { computer?: ComputerId }, problem: unknown) {
      if (!(
        problem instanceof WithoutChat || problem instanceof OpenedTerminal
      ))
        return;
      if (problem.why)
        store.setProblem(ref, toolName(ref), problem.why, ref.computer);
    },
    // Forgets what Ducky learned, and asks again.
    async again(ref: ToolRef, computer?: ComputerId) {
      if (store.problem(ref, computer))
        store.setProblem(ref, toolName(ref), null, computer);
      skills.clear();
      accounts.clear();
      await refresh(ref.orchestrator, true, computer);
    },
  };
}

export type ToolReader = ReturnType<typeof createToolReader>;

// What to tell the owner about a start that failed. The adapter does not know the name of
// the tool.
export function explained(
  tools: ToolReader | undefined,
  ref: ToolRef & { computer?: ComputerId },
  problem: NotStarted,
) {
  const { computer } = ref;
  const why =
    problem instanceof WithoutChat && tools?.missing(ref, { computer });
  return why ? new NotStarted(why, problem.temporary) : problem;
}
