import { createHash } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import { tailOf } from "../shared/blocked.ts";
import { leadJob, talkOf } from "../shared/chat.ts";
import { completionOf, describeCompletion } from "../shared/completions.ts";
import { linksTask, repositoryOf, taskIds } from "../shared/links.ts";
import { limitsOf } from "../shared/limits.ts";
import { stateOf } from "../shared/outside.ts";
import { conditionLabel } from "../shared/plans.ts";
import {
  isOver,
  nameOf as planName,
  needsOwner,
  stepLabel,
  stepUses,
  topicOf,
} from "../shared/roadmaps.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Chat } from "../shared/schema/chats.ts";
import { kindOf } from "../shared/schema/kinds.ts";
import { profileOf, type ProfileId } from "../shared/schema/profiles.ts";
import { type Limits } from "../shared/schema/limits.ts";
import { type Condition } from "../shared/schema/plans.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import {
  planLimit,
  reasonLimit,
  stepLimit,
  type Proposal,
  type ShownRoadmap,
} from "../shared/schema/roadmaps.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Relation, type Task } from "../shared/schema/tasks.ts";
import {
  agentServices,
  codeServices,
  taskServices,
} from "../services/index.ts";
import {
  hasCode,
  inProject,
  listKey,
  ownsTask,
  unknownBlocks,
} from "../shared/tasks.ts";
import { designerAt, workflowOf } from "../shared/workflows-bots.ts";
import {
  answererNow,
  approverOf,
  answersItself,
  mergesItself,
} from "../shared/workflows-deciders.ts";
import { runLabel } from "../shared/workflows-words.ts";
import { type Lead } from "./access.ts";
import { historyOf, launchAt } from "./blocks.ts";
import { type Context } from "./context.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { notEarlyIn } from "./roadmaps-shape.ts";
import { type Stores } from "./storage/index.ts";

export { newKey } from "./keys.ts";

export const hashOf = (key: string) =>
  createHash("sha256").update(key).digest("hex");

// The conversation that has this key, as long as it is one of its project and its
// teammate still leads.
export function findLead(
  { bots, roadmaps }: Pick<Stores, "bots" | "roadmaps">,
  known: Pick<Chat, "id" | "projectId" | "botId">[],
  key: string,
): Lead | undefined {
  const chatId = roadmaps.chatOf(hashOf(key));
  const chat = known.find((c) => c.id === chatId);
  const teammate = bots.list().find((b) => b.id === chat?.botId);
  return chat && talkOf(teammate) === leadJob && !teammate?.deleted
    ? { chatId: chat.id, projectId: chat.projectId }
    : undefined;
}

export const howToPropose = (
  automatic: boolean,
  designs = false,
  // Without a code service, the owner merges on this Mac.
  alone = false,
  // Why no step can wait for code that is not merged yet.
  notEarly?: string,
) => ({
  send: 'JSON: {"name":"…","steps":[…],"message":{…}} for a new plan, or {"changes":"<ID of a plan>","steps":[…]} for a new version of one. The message is optional.',
  name: 'Your short name for the topic of a new plan, such as "Speed". At most 40 characters. Only the owner changes it later.',
  changes:
    "The ID of a plan in plans or proposals. Without changes and name, it is a new version of the only plan that runs.",
  step: {
    key: "Your short name for the step, such as api. Lowercase letters, numbers and dashes.",
    taskId: "The ID of an open task of this project.",
    botId: "The ID of a teammate with canDoStep.",
    use: "Optional. One of the uses of the teammate. Without it, the first one.",
    direction:
      "Optional. What the teammate must know that the task does not say.",
    reason: `Why this step, and why now, in one sentence of at most ${reasonLimit} characters.`,
    ...(designs && {
      without:
        "Optional. Each task that writes code starts with a design here. For a small task that needs none, say why in one sentence, and it starts with the code. The owner sees it before the approval, and can change it.",
    }),
    after:
      'What it waits for: [{"step":"<key>","until":"finished"}] for the end of the agent of that step, ' +
      (notEarly
        ? ""
        : '"code" for its committed code, before its review ends, ') +
      'or "merged" for the merge of ' +
      (alone ? "its branch by the owner" : "its pull request") +
      ", which can come later. It starts once all of them are done. Without it, the step starts at once.",
    afterPlans: `Optional. The same for steps of other plans that run: [{"plan":"<ID of that plan>","step":"<key>","until":"merged"}]. If that can no longer happen, the owner decides how the step goes on.`,
    files:
      'Optional. Your guess of the files or folders that it changes: ["server/routes","README.md"]. The owner then reads which other work may change the same ones. It never holds a step back.',
  },
  message: {
    agentId:
      "The ID of an agent of this project that is at rest and has a task.",
    text: "What it must do. Ducky sends it when the owner approves, and never later.",
    reason: "Why, in one sentence.",
  },
  rules: [
    `Up to ${planLimit} plans at the same time, one for each topic, each with at most ${stepLimit} steps that are not over. A step is over when it is done or left out. One that waits, works, is in review, is ready to merge or needs the owner is not over.`,
    "Send a new plan for a separate topic, and a new version for more work on the same topic. A task is in only one plan. Two topics that change the same code must wait for each other, or be one plan.",
    "While a plan runs, a new version changes only the steps that did not start. Send every step that must still start, without those that started. The new steps can wait for those. As steps end, you can add others: stepsThatYouCanAdd of the plan says how many.",
    `A step that writes code continues with the workflow of the project: the review, the fixes${alone ? " and the final check" : ", the final check and the conflicts"}. So give it no step of its own.`,
    alone
      ? "This project has no pull requests. The work of a step ends on its branch on this Mac, and only the owner merges it. Say which steps wait for that."
      : automatic
        ? "Ducky merges a pull request after the answer Merge of its final check, and the owner merges the others. You never merge. Say which steps wait for a merge."
        : "Only the owner merges. Say which steps wait for that.",
    notEarly
      ? `No step can wait for "code" here. ${notEarly}`
      : 'Use "code" for two tasks that only change the same code, and "merged" for a task that needs the finished result of the other one. A step that waited for "code" is itself waited for until its merge.',
  ],
});

// Nothing that Ducky read about another project, and no name of an account.
const sources = (): Record<string, string> => ({
  ...Object.fromEntries(
    agentServices().map(({ id, name }) => [
      id,
      `${name} did not answer, so its agents can be missing or old.`,
    ]),
  ),
  ...Object.fromEntries(
    taskServices().map(({ errors, prompts }) => [errors, prompts.partial]),
  ),
  ...Object.fromEntries(
    codeServices().flatMap(({ account, errors }) => [
      [
        errors,
        "The pull requests were not read completely, so some can be missing or old.",
      ],
      [account, "Ducky does not know which pull requests are of the owner."],
    ]),
  ),
  findings: "The review comments were not read completely.",
});

const address = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g;

// An address can be in a title that somebody wrote.
export const withoutAddresses = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_, part: unknown) =>
      typeof part === "string" ? part.replace(address, "<address>") : part,
    ),
  );

// The ID is for a step of a plan, and the text says what it is.
const workOf = (use?: ProfileId) => use && { use, does: profileOf(use).use };

// What the lead of a project knows about it. It names each field, so a new field of a
// snapshot never reaches an agent by itself.
export function describe(
  data: Snapshot,
  project: LinkedProject,
  {
    limits,
    free,
    readAt,
    approved = [],
    answers = [],
    said = {},
    notEarly,
  }: {
    limits: Limits;
    // Absent when a tool did not answer.
    free?: number | "no limit";
    readAt: string;
    approved?: ShownRoadmap[];
    // Those that wait for the owner, or that the owner refused.
    answers?: ShownRoadmap[];
    // The last answer of the agent of each step that needs the owner.
    said?: Record<string, string>;
    // Why no step can wait for code that is not merged yet.
    notEarly?: string;
  },
) {
  const { assignments = [], projects = [] } = data;
  const listed = data.taskLists?.[listKey(project)];
  const tasks = data.tasks.filter(
    (t) => listed?.includes(t.id) || inProject(t, project),
  );
  const own = new Set(tasks.map((t) => t.id));
  const alone = (key: "sourceId" | "repository") =>
    projects.filter((p) => p[key] === project[key]).length === 1;
  const inCheckout = new Set(
    data.sources
      ?.find((s) => s.id === project.sourceId)
      ?.workspaces.map((w) => w.id),
  );
  const isOurs = (agent: Agent) => {
    // A conversation is between the owner and its teammate.
    if (agent.chat) return false;
    const launch = assignments.find((a) => a.agentId === agent.id);
    if (launch) return launch.projectId === project.id;
    if (!inCheckout.has(agent.workspace?.id ?? "")) return false;
    const ids = taskIds(agent, data);
    return ids.length ? ids.some((id) => own.has(id)) : alone("sourceId");
  };
  const agents = data.agents.filter(isOurs);
  const tasksOf = (pr: PR) =>
    tasks.filter((t) => linksTask(pr, t)).map((t) => t.id);
  const pulls = data.prs.filter(
    (pr) =>
      repositoryOf(pr.url) === project.repository.toLowerCase() &&
      (alone("repository") || tasksOf(pr).length),
  );
  const isKnown = (condition: Condition) =>
    condition.type === "agent"
      ? agents.some((a) => a.id === condition.id)
      : condition.type === "task"
        ? own.has(condition.id) || ownsTask(project, condition.id)
        : alone("repository") ||
          pulls.some((p) => p.number === condition.number);
  // A task of another project can block one of this project.
  const related = (relation: Relation) => ({
    tasks: relation.tasks.map(({ id, title, completed }) =>
      own.has(id) || ownsTask(project, id)
        ? { id: own.has(id) ? id : undefined, title, completed }
        : { title: "A task outside of this project", completed },
    ),
    notRead: relation.unchecked || undefined,
  });
  const team = botsOf(data.bots, project.sourceId);
  const nameOf = (id?: string) => data.bots?.find((b) => b.id === id)?.name;
  const runs = data.workflows?.runs ?? [];
  const automatic = mergesItself(project.sourceId, data);
  const designer = designerAt(
    workflowOf(data.workflows?.saved, project.sourceId),
    data.bots,
  );
  const planOf = (plan: ShownRoadmap) => ({
    ...{ id: topicOf(plan), name: planName(plan) },
    ...answerOf(plan),
  });
  const answerOf = ({ createdAt, message, state, steps }: ShownRoadmap) => ({
    createdAt,
    state: state.kind,
    ...("reason" in state && { reasonOfTheOwner: state.reason }),
    steps: steps.map((s) => ({
      ...{ key: s.key, taskId: s.taskId, title: s.title },
      ...{ teammate: nameOf(s.botId), ...workOf(s.use), after: s.after },
      ...{ afterPlans: s.afterPlans, files: s.files },
      ...{ designedBy: nameOf(s.designerId), withoutADesign: s.without },
      state:
        state.kind === "proposed" || state.kind === "refused"
          ? undefined
          : stepLabel(s, data.prs).label,
      note:
        "reason" in s.state
          ? s.state.reason
          : "note" in s.state
            ? s.state.note
            : undefined,
      pullRequest: s.pull?.number,
      lastAnswerOfItsAgent: said[s.launchId],
      blockedAgents: runs
        .find((r) => r.id === s.launchId)
        ?.blocks?.map(historyOf),
      changedSince: s.changes.length ? s.changes : undefined,
      problem: s.problem,
    })),
    message: message && {
      agentId: message.agentId,
      state: message.state.kind,
      problem: message.problem,
    },
  });
  const taskOf = (task: Task) => {
    const run = runs.find((r) => r.taskId === task.id && !r.dismissed);
    const ended = completionOf(data.completions, task.id);
    const result = ended && describeCompletion(ended);
    return {
      ...{ id: task.id, title: task.title, url: task.url, due: task.due },
      ...{ completed: task.completed, openSubtasks: task.openSubtasks },
      fromOutside: task.outside && {
        author: task.author,
        confirmed:
          stateOf(
            task,
            data.outside?.confirmed.find((t) => t.taskId === task.id),
          ) === "confirmed",
      },
      parentId: own.has(task.parentId ?? "") ? task.parentId : undefined,
      blockedBy: task.relations
        ? related(task.relations.blockedBy)
        : (unknownBlocks(task) ?? "Ducky could not read what blocks it."),
      blocking: task.relations && related(task.relations.blocking),
      workflow:
        run && [runLabel(run).label, runLabel(run).detail].filter(Boolean),
      // Its agent ended without a pull request, and it is not completed.
      result: result && [result.label, result.reason].filter(Boolean),
    };
  };
  const running = approved.filter((r) => r.state.kind === "running");
  const versionOf = (plan: ShownRoadmap) =>
    running.find((r) => topicOf(r) === topicOf(plan));
  const open = ({ steps }: ShownRoadmap) =>
    steps.filter((s) => !isOver(s.state)).length;
  // As a new proposal counts them.
  const taken =
    running.length +
    answers.filter((r) => r.state.kind === "proposed" && !versionOf(r)).length;
  const notRead = [
    ...Object.entries(sources()).flatMap(([key, text]) =>
      data.errors[key as keyof Snapshot["errors"]] ? [text] : [],
    ),
    project.outage && `About this project: ${project.outage.reason}`,
    data.taskLists &&
      !listed &&
      "The list of the open tasks was not read completely.",
    data.overlaps?.leftOut[project.id] &&
      `${data.overlaps.leftOut[project.id]} tasks in progress were not compared with the others.`,
    !data.overlaps && "The tasks were not compared with each other yet.",
  ].filter((text) => typeof text === "string");
  return withoutAddresses({
    readAt,
    notRead,
    project: {
      name: project.name,
      repository: hasCode(project)
        ? project.repository
        : "None. This project is a Git folder on this Mac.",
      whoMerges:
        automatic && hasCode(project)
          ? "Ducky, after the answer Merge of the final check. Else the owner."
          : "The owner",
      whoAnswersABlockedAgent: answersItself(project.sourceId, data)
        ? "The Chief of Staff, in a separate look at each one. Else the owner. You cannot answer an agent here."
        : answererNow(project.sourceId, data) === "later"
          ? "The owner. After 4 hours without an answer, the Chief of Staff, in a separate look at each one. You cannot answer an agent here."
          : "The owner",
      whoDesignsATask:
        designer &&
        `${designer.name}, before the code. ${approverOf(project.sourceId, data).why}`,
    },
    tasks: tasks.map(taskOf),
    conflicts: (data.overlaps?.list ?? [])
      .filter((o) => o.projectId === project.id)
      .map(({ outdated, result, sides }) => ({
        between: sides.map(({ item, taskIds }) => ({
          taskIds: taskIds.filter((id) => own.has(id)),
          pullRequest: pulls.find((p) => p.url === item)?.number,
        })),
        ...(result.kind === "compared"
          ? { files: result.files }
          : { notCompared: true }),
        outdated: outdated || undefined,
      })),
    agents: agents.map((a) => {
      const start = assignments.find(
        (l) => l.agentId === a.id && !l.existingAgentId,
      );
      return {
        ...{ id: a.id, title: a.title, state: a.status },
        ...{ updatedAt: a.updatedAt },
        ...{ teammate: nameOf(start?.botId), ...workOf(start?.profile) },
        taskIds: taskIds(a, data).filter((id) => own.has(id)),
        pullRequest: a.prNumber,
      };
    }),
    pullRequests: pulls.map((pr) => ({
      ...{ number: pr.number, title: pr.title, url: pr.url },
      ...{ draft: pr.draft, taskIds: tasksOf(pr) },
      checks: pr.ci ?? "none",
      failedChecks: pr.checks
        ?.filter((c) => c.status === "failed")
        .map((c) => c.name),
      ...{ review: pr.review, openComments: pr.unresolved },
      ...{ conflicts: pr.conflicts ?? "unknown", merge: pr.mergeState },
    })),
    plannedAgents: (data.plans?.list ?? [])
      .filter((p) => p.request.projectId === project.id)
      .map(({ awaited, condition, request, state, title }) => ({
        ...{ title, taskId: request.taskId, state: state.kind },
        ...{ teammate: nameOf(request.bot?.id), ...workOf(request.profile) },
        starts: isKnown(condition)
          ? conditionLabel(condition, awaited)
          : "After something outside of this project",
      })),
    teammates: team.map((bot) => ({
      ...{ id: bot.id, name: bot.name },
      job: kindOf(bot.kind).name,
      canDoStep: stepUses(bot.kind).length > 0,
      // The first one is what a step without a use gets.
      uses: stepUses(bot.kind).map(workOf),
    })),
    places: {
      paused: data.plans?.paused ?? false,
      atTheSameTime: {
        onThisMac: limits.running,
        inThisProject: limitsOf(limits, project.sourceId).running ?? "the same",
      },
      free: free ?? "unknown",
      plansThatYouCanAdd: Math.max(0, planLimit - taken),
    },
    plans: approved.map((r) => ({
      ...planOf(r),
      ...(running.includes(r) && {
        stepsThatYouCanAdd: Math.max(0, stepLimit - open(r)),
      }),
    })),
    proposals: answers.map((r) => ({
      ...planOf(r),
      changes: versionOf(r) && topicOf(r),
    })),
    how: howToPropose(
      ...([automatic, !!designer, !hasCode(project)] as const),
      notEarly,
    ),
  });
}

// A conversation that its tool does not have any more is over, so whoever has its key is
// not that conversation.
async function whileOpen(
  { knownChats, readProject, shownChats }: Context,
  { chatId, projectId }: Lead,
  answer: () => Promise<Answer>,
) {
  const read = await readProject(projectId).catch(() => undefined);
  const chat =
    read &&
    shownChats(read.catalog, [read.project]).find((c) => c.id === chatId);
  return !knownChats().some((c) => c.id === chatId) ||
    chat?.state.kind === "gone"
    ? refuse(401, "This conversation is over.")
    : answer();
}

export const receivePlan = (ducky: Context, lead: Lead, value: Proposal) =>
  whileOpen(ducky, lead, async () => {
    const { status, body } = await ducky.roadmapEngine.propose(lead, value);
    return { status, body: withoutAddresses(body) } as Answer;
  });

export const describeProject = (ducky: Context, lead: Lead) =>
  whileOpen(ducky, lead, () => readProject(ducky, lead));

// What is enough to know what an agent needs.
const longestAnswer = 4000;

// What the agents of the steps that need the owner last wrote, as far as their tools tell.
async function readAnswers(
  { projects, services, workflows }: Context,
  steps: ShownRoadmap["steps"],
  { agents }: Catalog,
) {
  const said: Record<string, string> = {};
  await Promise.all(
    steps.map(async ({ launchId, state }) => {
      if (!needsOwner(state)) return;
      const run = workflows.run(launchId);
      const at = run && run.state.kind !== "ready" ? run.state.step : undefined;
      const record =
        run && (at === "conflicts" || at === "final" || !at)
          ? launchAt(run, at ?? "final", projects)
          : projects.assignment(launchId);
      const id = record?.agentId ?? record?.existingAgentId;
      const agent = agents.find((a) => a.id === id);
      if (!agent || ["running", "waiting"].includes(agent.status)) return;
      const text = await services.orchestrators
        .find((o) => o.id === agent.orchestrator)!
        .answer(agent.id)
        .then(
          (answer) => answer.text,
          () => undefined,
        );
      if (text) said[launchId] = tailOf(text, longestAnswer);
    }),
  );
  return said;
}

async function readProject(ducky: Context, lead: Lead): Promise<Answer> {
  const { directory, limits, projectView, roadmapEngine, slots } = ducky;
  const { projectId } = lead;
  const { value, age } = await projectView(projectId).recentShown();
  if ("status" in value)
    return refuse(404, "This project is not available now.");
  const project = value.projects?.find((p) => p.id === projectId);
  if (!project) return refuse(404, "This project is not available now.");
  const catalog = await directory().catch(() => undefined);
  const { answers, approved } = roadmapEngine.of(projectId);
  const running = approved.filter((r) => r.state.kind === "running");
  const said =
    catalog &&
    (await readAnswers(
      ducky,
      running.flatMap((r) => r.steps),
      catalog,
    ));
  return ok(
    // With the launches of other projects, which say whose an agent is.
    describe(
      { ...value, assignments: ducky.projects.allAssignments() },
      project,
      {
        limits: limits.get(),
        free:
          !catalog || catalog.errors.length
            ? undefined
            : slots.free(catalog, project.sourceId),
        readAt: new Date(Date.now() - age).toISOString(),
        ...{ approved, answers, said },
        notEarly: notEarlyIn(project, ducky),
      },
    ),
  );
}
