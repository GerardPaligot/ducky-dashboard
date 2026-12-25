import { type Findings } from "./findings.ts";
import { comparable, launchBranch, launchPrompt } from "./launch.ts";
import { publishPrompt } from "./publish.ts";
import { type Agent } from "./schema/agents.ts";
import { type Bot } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import {
  type Assignment,
  type LaunchRequest,
  type NextSteps,
} from "./schema/launch.ts";
import { profileOf, type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import {
  author,
  type Run,
  type ShownRun,
  type StepId,
  type TriggerId,
  type Workflow,
} from "./schema/workflows.ts";

// What starts a bot, in the order of the work. A new trigger is a new line.
export const triggers: {
  id: TriggerId;
  title: string;
  // The only job that fits.
  job: ProfileId;
  // The agent that wrote the code can do it too.
  author: boolean;
}[] = [
  {
    id: "review",
    title: "A pull request opens",
    job: "reviewer",
    author: false,
  },
  {
    id: "fix",
    title: "A review has findings",
    job: "review-fixer",
    author: true,
  },
];

export const stepNames: Record<StepId, string> = {
  code: "Write the code",
  open: "Open the pull request",
  review: "Review it",
  fix: "Fix the findings",
};

export const authorName = "The bot that wrote the code";

export const runItem = (id: string) => "Workflow:" + id;

// What a project has before the owner changes it.
export const firstWorkflow = (sourceId: string): Workflow => ({
  sourceId,
  on: false,
  openPR: false,
  fix: author,
});

export const workflowOf = (workflows: Workflow[] = [], sourceId: string) =>
  workflows.find((w) => w.sourceId === sourceId) ?? firstWorkflow(sourceId);

// Why a trigger refuses a bot.
export function misfit(id: TriggerId, bot: Pick<Bot, "name" | "job">) {
  const { title, job } = triggers.find((t) => t.id === id)!;
  if (bot.job !== job)
    return `“${title}” needs a bot with the job “${profileOf(job).job}”. The job of ${bot.name} is “${profileOf(bot.job).job}”.`;
}

// The bot of a trigger. One that was deleted or got another job starts nothing.
export function botAt(id: TriggerId, workflow: Workflow, bots: Bot[] = []) {
  const bot = bots.find(
    (b) =>
      b.id === workflow[id] && !b.deleted && b.sourceId === workflow.sourceId,
  );
  return bot && !misfit(id, bot) ? bot : undefined;
}

// Whether a launch can have next steps: a new agent that writes code from a task.
export const canFollow = ({
  profile,
  taskId,
  prNumber,
  existingAgentId,
  comparison,
}: Pick<
  LaunchRequest,
  "profile" | "taskId" | "prNumber" | "existingAgentId" | "comparison"
>) =>
  !!taskId &&
  !prNumber &&
  !existingAgentId &&
  !comparison &&
  comparable.some((p) => p.id === profile);

// These stand for what is not known yet, and no real one looks like them.
const unknown = {
  prNumber: 900_000_000_001,
  revision: "0".repeat(40),
  finding: 900_000_000_002,
};

// What Ducky fills in the prompts of the steps, and nothing else.
export const blanks = {
  prNumber: "<number of the pull request>",
  revision: "<commit of the pull request>",
  findings: "<IDs of the comments>",
};

const withBlanks = (prompt: string) =>
  prompt
    .replaceAll(String(unknown.prNumber), blanks.prNumber)
    .replaceAll(unknown.revision, blanks.revision)
    .replaceAll(String(unknown.finding), blanks.findings);

// The approved prompt with what is known now. The launch rebuilds the prompt and
// refuses one that differs, so nothing else can have changed.
export const fillBlanks = (
  prompt: string,
  {
    prNumber,
    revision,
    findings = [],
  }: { prNumber: number; revision: string; findings?: number[] },
) =>
  prompt
    .replaceAll(blanks.prNumber, String(prNumber))
    .replaceAll(blanks.revision, revision)
    .replaceAll(blanks.findings, findings.join(", "));

// The steps that follow a launch, as the form shows them and the server checks them.
export function stepsAfter(
  request: LaunchRequest,
  {
    workflow,
    bots,
    project,
    base,
    comments,
    ids,
  }: {
    workflow: Workflow;
    bots?: Bot[];
    project: DuckyProject;
    // The default branch.
    base: string;
    // Who posts the comments of the reviewer.
    comments?: Commenter;
    ids: Record<Exclude<StepId, "code">, string>;
  },
): NextSteps {
  const { repository } = project;
  const branch = launchBranch(request.requestId);
  const url = `https://github.com/${repository}/pull/${unknown.prNumber}`;
  const data = {
    agents: [],
    errors: {},
    findings: [{ url, open: [unknown.finding], requestId: ids.fix }],
    issues: [],
    projects: [project],
    prs: [
      {
        ...{ number: unknown.prNumber, title: "", url, branch },
        ...{ baseRefName: base, headRefOid: unknown.revision },
        review: "unknown" as const,
      },
    ],
    tasks: [],
  };
  const prompted = (step: LaunchRequest) => {
    const filled = {
      ...step,
      prNumber: unknown.prNumber,
      revision: unknown.revision,
    };
    return { ...step, prompt: withBlanks(launchPrompt(filled, data)) };
  };
  const byBot = (requestId: string, bot: Bot, more?: Partial<LaunchRequest>) =>
    prompted({
      requestId,
      projectId: request.projectId,
      taskId: request.taskId,
      profile: bot.job,
      ...bot.settings,
      bot: { id: bot.id, instructions: bot.instructions },
      includeRelated: false,
      instructions: "",
      ...more,
    });
  const reviewer = botAt("review", workflow, bots);
  const fixer = botAt("fix", workflow, bots);
  // Without comments on GitHub, there is nothing to send.
  const posts = !!reviewer?.comments;
  return {
    open: workflow.openPR
      ? {
          requestId: ids.open,
          prompt: publishPrompt(
            {
              ...{ repository, branch, base, files: 0, draft: false },
              taskId: request.taskId,
            },
            false,
          ),
        }
      : undefined,
    review:
      reviewer &&
      byBot(ids.review, reviewer, posts && comments ? { comments } : {}),
    fix: !posts
      ? undefined
      : workflow.fix === author
        ? prompted({
            requestId: ids.fix,
            orchestrator: request.orchestrator,
            projectId: request.projectId,
            profile: "findings-fixer",
            provider: request.provider,
            instructions: "",
          })
        : fixer && byBot(ids.fix, fixer),
  };
}

export function showRun({ next, done: _, ...run }: Run): ShownRun {
  const { open, review, fix } = next;
  return {
    ...run,
    steps: [
      { id: "code", by: run.botId, requestId: run.id },
      { id: "open", by: open ? author : "you", requestId: open?.requestId },
      ...(review
        ? [
            {
              id: "review" as const,
              by: review.bot?.id,
              requestId: review.requestId,
            },
          ]
        : []),
      ...(fix
        ? [
            {
              id: "fix" as const,
              by: fix.bot?.id ?? author,
              requestId: fix.requestId,
            },
          ]
        : []),
    ],
  };
}

// The robot comments that nobody resolved, also those where a person wrote.
export const unresolved = ({ threads }: Findings) =>
  threads.filter((t) => !t.resolved).length;

// The next step can start, or runs, without the owner.
export const goesOn = ({ state }: Pick<ShownRun, "state">) =>
  state.kind === "waiting" && !state.you;

// The agents that did a step of a workflow.
export function agentsOf(
  { steps }: Pick<ShownRun, "steps">,
  assignments: Assignment[] = [],
) {
  const ids = steps.map((s) => s.requestId);
  return new Set(
    assignments
      .filter((a) => ids.includes(a.requestId))
      .flatMap((a) => a.agentId ?? a.existingAgentId ?? []),
  );
}

// What a workflow changes about an agent that ended: the next step takes over, or the
// workflow ended too and speaks for it. What the agent does later is other work.
export function followedAs(
  agent: Pick<Agent, "id" | "updatedAt">,
  runs: ShownRun[] = [],
  assignments: Assignment[] = [],
): "next" | "ready" | undefined {
  const mine = runs.filter((r) => agentsOf(r, assignments).has(agent.id));
  if (mine.some(goesOn)) return "next";
  if (
    mine.some(
      ({ state }) =>
        state.kind !== "waiting" &&
        !!state.at &&
        Date.parse(agent.updatedAt) <= Date.parse(state.at),
    )
  )
    return "ready";
}

const findings = (count: number) =>
  `${count} ${count === 1 ? "finding stays" : "findings stay"} open`;

// What to say about a workflow, in a list and on its task.
export function runLabel({ state, pull }: ShownRun): {
  tone: string;
  label: string;
  detail?: string;
} {
  switch (state.kind) {
    case "ready":
      return {
        tone: "passed",
        label: "Ready for you",
        detail:
          [
            state.open === undefined
              ? ""
              : state.open
                ? findings(state.open) + "."
                : "No finding is open.",
            state.note,
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      };
    case "stopped":
      return {
        tone: "waiting",
        label: "Workflow stopped",
        detail: state.reason,
      };
    case "waiting": {
      const at = {
        code: "Writing the code",
        open: "Opening the pull request",
        review: pull ? `Reviewing #${pull.number}` : "Reviewing",
        fix: "Fixing the findings",
      }[state.step];
      return {
        tone: state.you ? "waiting" : "running",
        label: state.you ? "Waits for you" : at,
        detail: state.note,
      };
    }
  }
}

// What each step of a workflow became.
export function stepState(run: ShownRun, id: StepId) {
  const { state, steps } = run;
  if (state.kind === "ready")
    // Without a finding, nobody had to fix anything.
    return id === "fix" && !state.fixed ? "skipped" : "done";
  const at = steps.findIndex((s) => s.id === state.step);
  const place = steps.findIndex((s) => s.id === id);
  if (place < at) return "done";
  if (place > at) return "next";
  return state.kind === "stopped" ? "stopped" : "now";
}
