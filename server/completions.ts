// What becomes of a task whose agent needs no pull request: Ducky gets its answer, asks the
// Chief of Staff to check it, then completes the task or asks the owner. The conversation, the
// places and the queue are those of the workflows.
import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { howToAsk } from "../shared/asking.ts";
import { botsOf } from "../shared/bots.ts";
import { chiefOf, noChief } from "../shared/blocked.ts";
import {
  backLimit,
  callsOut,
  choicesFor,
  completionState,
  endsItself,
  eventFor,
  fillEnd,
  fillJudge,
  goOnPrompt,
  hasFinished,
  isCommentOf,
  isOver,
  isWritten,
  judgeLimit,
  lastEvent,
  resultOf,
  seenAt,
  signedComment,
  timesBack,
  timesJudged,
  versionMark,
  writesNoCode,
} from "../shared/completions.ts";
import { justLaunched, launchPrompt } from "../shared/launch.ts";
import { agentIdOf } from "../shared/launches.ts";
import { pullsProblem, taskPRs } from "../shared/links.ts";
import { leakOf } from "../shared/local.ts";
import { markerOf } from "../shared/marker.ts";
import { pausedNote } from "../shared/plans.ts";
import { isOver as isStepOver } from "../shared/roadmaps.ts";
import {
  type Completion,
  type CompletionEvent,
  type CompletionRequest,
  type Ending,
  type Judgement,
  type ShownCompletion,
  resultLimit,
} from "../shared/schema/completions.ts";
import { reasonLimit } from "../shared/schema/checks.ts";
import {
  type ApprovedLaunch,
  type Assignment,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { pausedReason } from "../shared/services.ts";
import { talkJob } from "../shared/talks.ts";
import { hasCode, taskName } from "../shared/tasks.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { type JudgeKey } from "./access.ts";
import { type Context } from "./context.ts";
import { waitingDesigns } from "./decisions.ts";
import { type Planning } from "./launch-planning.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { hiddenIn } from "./linked.ts";
import { countHere, type Catalog } from "./orchestrators/index.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { heardBy, silent, toTalk } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { type createTalking } from "./talking.ts";
import { readTitles } from "./titles.ts";
import { noCode, isAtWork, wait } from "./turns.ts";
import {
  type Holder,
  type Next,
  type Starting,
  type Turn,
} from "./workflows-types.ts";
import { alone } from "./worktrees.ts";

type Keys = Pick<Stores, "completions" | "checks">;

type Launches = Pick<Stores, "projects">;

type Event<Kind extends CompletionEvent["kind"]> = Extract<
  CompletionEvent,
  { kind: Kind }
>;

// What each agent can answer, for one whose answer Ducky cannot read.
export const howToEnd = {
  finished: { answer: "finished", result: "…", comment: "<link>" },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ question: "…", recommend: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    `\`result\` has at most ${resultLimit} characters, and each other text ${reasonLimit}.`,
    "`comment` is only for a result that you already wrote on the task, because you were told to. Leave it out otherwise.",
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself and go on.",
  ],
};

export const howToJudge = {
  send: "One of these as JSON, once.",
  complete: { answer: "complete", reason: "…" },
  back: { answer: "back", reason: "…" },
  keep: { answer: "keep", reason: "…", until: "2030-01-31" },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ question: "…", reason: "…" },
    recommend: { do: "complete or send", message: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    `Each text has at most ${reasonLimit} characters.`,
    "`until` is optional. In recommend, `message` is only with send.",
    "Ducky refuses ask without one of the reasons in `because`.",
  ],
};

const now = () => new Date().toISOString();

// The step of a workflow that has the same switch and the same words.
const step = "final";

// How often Ducky asks if somebody completed a task that waits for the owner.
const askedEvery = 5 * 60_000;

// How long the pages have a result after the end of its task.
const keptFor = 90 * 24 * 60 * 60_000;

// How much of a long text of an ended task the pages always have.
const cutAt = 200;

// How long Ducky tries to complete an issue when the code service does not answer.
const triesFor = 60 * 60_000;

const callsSomebody =
  "The result has a mention or a command, which can call somebody or start a bot.";

// Whether only the owner, or newer work, can move it.
const rests = (value: Completion) =>
  ["asks", "kept", "question", "silent", "stopped"].includes(
    completionState(value).kind,
  );

// The launch that has to answer now: the first one, or the last message.
const answering = ({ events, id }: Pick<Completion, "events" | "id">) =>
  events.findLast((e) => e.kind === "sent")?.requestId ?? id;

const requestOf = (record: Assignment): Parameters<typeof endsItself>[0] => ({
  ...record,
  design: undefined,
});

// Gives the agent of a task its key, and remembers the task before the start.
export function giveEnd(
  { completions }: Pick<Stores, "completions">,
  address: string,
  task: Pick<Completion, "id" | "projectId" | "title"> & { taskId?: string },
  prompt: string,
) {
  const key = randomBytes(32).toString("base64url");
  const { taskId } = task;
  if (taskId)
    completions.add({ ...task, taskId, createdAt: now(), events: [] });
  completions.saveKey(task.id, hashOf(key));
  return fillEnd(prompt, address, key);
}

// The task that this key can answer for. The key ends with the next thing that happens.
export function findEnd(
  { completions }: Pick<Stores, "completions">,
  key: string,
): string | undefined {
  const id = completions.ownerOf(hashOf(key));
  const value = id ? completions.get(id) : undefined;
  const kind = value && lastEvent(value)?.kind;
  return id &&
    value &&
    (!kind ||
      ["sent", "answered", "finished", "question", "silent"].includes(kind))
    ? id
    : undefined;
}

// The check that this key can answer, as long as it is the last one.
export function findJudge(
  { checks, completions }: Keys,
  key: string,
): JudgeKey | undefined {
  const requestId = checks.ownerOf(hashOf(key));
  const found =
    requestId &&
    completions.open().find((value) => {
      const last = lastEvent(value);
      return (
        (last?.kind === "checking" || last?.kind === "judged") &&
        last.requestId === requestId
      );
    });
  return found ? { id: found.id, requestId } : undefined;
}

// Whoever has the key of an agent that ended is not that agent.
const isAlive = async (ducky: Context, requestId: string) =>
  isAtWork(
    await ducky.workflowEngine.turnOf(
      ducky.projects.assignment(requestId),
      await ducky.directory(),
    ),
  );

const over = () =>
  refuse(
    401,
    "Ducky does not wait for this answer any more, so it changes nothing. Stop here.",
  );

// The same answer again is a retry after a lost response.
const isSame = (last: CompletionEvent, event: CompletionEvent) =>
  isDeepStrictEqual(
    JSON.parse(JSON.stringify({ ...last, at: "" })),
    JSON.parse(JSON.stringify({ ...event, at: "" })),
  );

export async function receiveEnd(
  ducky: Context,
  id: string,
  value: Ending,
): Promise<Answer> {
  const { completions, projects, workflows } = ducky;
  const event: CompletionEvent =
    value.answer === "finished"
      ? {
          ...{ kind: "finished", at: now(), result: value.result },
          comment: value.comment,
        }
      : {
          ...{ kind: "question", at: now(), because: value.because },
          ...{ question: value.question, recommend: value.recommend },
        };
  const lastOf = (value = completions.get(id)) => value && lastEvent(value);
  const known = () => {
    const last = lastOf();
    if (last && isSame(last, event)) return ok();
    // The owner can answer a question in the conversation of the agent, which then ends again.
    return last?.kind === "finished"
      ? refuse(409, "Ducky already has another answer for this task.")
      : undefined;
  };
  const before = known();
  if (before) return before;
  const found = completions.get(id);
  // The pages show this link to the owner, and an agent can be told to send any address.
  if (
    found &&
    value.answer === "finished" &&
    value.comment &&
    !isCommentOf(found.taskId, value.comment)
  )
    return {
      status: 400,
      body: {
        error:
          "`comment` is not the address of a comment on this issue. Correct it or leave it out, then send the answer again.",
        how: howToEnd,
      },
    };
  if (!found || !(await isAlive(ducky, answering(found)))) return over();
  const run = workflows.run(id);
  if (
    run &&
    (run.dismissed ||
      run.pull ||
      run.state.kind !== "waiting" ||
      run.state.step !== "code")
  )
    return refuse(
      409,
      "The workflow of this task goes on with your code, so it needs no such answer. End your turn.",
    );
  if (!projects.assignment(id)) return over();
  return completions.note(id, found, event) ? ok() : (known() ?? over());
}

function waitingFor(
  { completions }: Pick<Stores, "completions">,
  { id, requestId }: JudgeKey,
) {
  const value = completions.get(id);
  const last = value && lastEvent(value);
  return last?.kind === "checking" && last.requestId === requestId
    ? value
    : undefined;
}

// What the agent of a check reads.
export async function describeJudge(
  ducky: Context,
  key: JudgeKey,
): Promise<Answer> {
  if (!waitingFor(ducky, key) || !(await isAlive(ducky, key.requestId)))
    return over();
  const value = waitingFor(ducky, key);
  const result = value && resultOf(value);
  if (!value || !result) return over();
  const record = ducky.projects.assignment(value.id);
  return ok(
    withoutAddresses({
      task: { id: value.taskId, title: value.title },
      agent: { use: record?.profile, startedAt: record?.createdAt },
      result: result.result,
      comment: result.comment,
      earlier: value.events
        .slice(0, value.events.lastIndexOf(result))
        .flatMap((e) =>
          e.kind === "finished"
            ? [{ what: "result", text: e.result }]
            : e.kind === "question"
              ? [{ what: "question of the agent", text: e.question }]
              : e.kind === "judged"
                ? [{ what: `check: ${e.answer}`, text: e.reason }]
                : e.kind === "sent"
                  ? [
                      {
                        what: e.by === "you" ? "from the owner" : "sent back",
                        text: e.text,
                      },
                    ]
                  : [],
        ),
      how: howToJudge,
    }),
  );
}

export async function receiveJudge(
  ducky: Context,
  key: JudgeKey,
  { answer, ...words }: Judgement,
): Promise<Answer> {
  const { completions } = ducky;
  const event: CompletionEvent = {
    ...{ kind: "judged", at: now(), requestId: key.requestId, answer },
    ...words,
  };
  const lastOf = (value = completions.get(key.id)) => value && lastEvent(value);
  const known = () => {
    const last = lastOf();
    if (last?.kind !== "judged" || last.requestId !== key.requestId) return;
    return isSame(last, event)
      ? ok()
      : refuse(409, "Ducky already has another answer of this check.");
  };
  const before = known();
  if (before) return before;
  if (!waitingFor(ducky, key) || !(await isAlive(ducky, key.requestId)))
    return over();
  const found = waitingFor(ducky, key);
  return found && completions.note(key.id, found, event)
    ? ok()
    : (known() ?? over());
}

// Whether the agent of this launch finished its task, for what waits for its end. Undefined
// when Ducky never asked it, as in an older release, or when it wrote code.
export function endOf(
  { completions, projects }: Launches & Pick<Stores, "completions">,
  id: string,
):
  | { kind: "finished" }
  | { kind: "open" }
  | { kind: "needsYou"; reason: string }
  | undefined {
  const record = projects.assignment(id);
  const value = completions.get(id);
  if (!record || !value) return;
  // It left code after all, so its pull request says it.
  if (value.events.at(-1)?.kind === "over" && !writesNoCode(requestOf(record)))
    return;
  const state = completionState(value);
  // Ducky did not look yet if an agent that writes code left some.
  if (
    state.kind === "finished" &&
    !value.hold?.busy &&
    !writesNoCode(requestOf(record))
  )
    return { kind: "open" };
  if (hasFinished(value)) return { kind: "finished" };
  if (state.kind === "question")
    return { kind: "needsYou", reason: state.question };
  if (state.kind === "silent")
    return { kind: "needsYou", reason: state.reason };
  if (!writesNoCode(requestOf(record)))
    return value.events.length ? { kind: "open" } : undefined;
  return state.kind === "over"
    ? { kind: "needsYou", reason: "Its agent did not finish this task." }
    : { kind: "open" };
}

// What the pages see. A task whose agent ended in an older release is here too, because
// nobody told Ducky what that agent found.
export function showCompletions(
  {
    completions,
    designs,
    projects,
  }: Pick<Stores, "completions" | "designs" | "projects">,
  { agents }: Pick<Catalog, "agents">,
  visible: Pick<DuckyProject, "id">[],
  tasks: Task[],
): ShownCompletion[] {
  const ids = new Set(visible.map((p) => p.id));
  const all = completions
    .since(new Date(Date.now() - keptFor).toISOString())
    .filter((c) => ids.has(c.projectId));
  // A design has its own page.
  const designed = new Set(designs.all().map((d) => d.id));
  const newest = new Map<string, Assignment>();
  const launches = projects.allAssignments();
  const launched = new Set(launches.map((a) => a.requestId));
  for (const a of launches) {
    if (!a.taskId || a.profile === talkJob || a.existingAgentId) continue;
    const last = newest.get(a.taskId);
    if (!last || Date.parse(a.createdAt) >= Date.parse(last.createdAt))
      newest.set(a.taskId, a);
  }
  const older = [...newest.values()].flatMap((a): ShownCompletion[] => {
    const { requestId: id, agentId, createdAt, projectId, status, taskId } = a;
    const agent = agents.find((x) => x.id === agentId);
    const task = tasks.find((t) => t.id === taskId);
    // Only one that the lists show as open can still be completed.
    return task &&
      !task.completed &&
      ids.has(projectId) &&
      status === "started" &&
      !designed.has(id) &&
      writesNoCode(requestOf(a)) &&
      !completions.get(id) &&
      (agent ? !["running", "waiting"].includes(agent.status) : !!a.ended)
      ? [
          {
            ...{ id, projectId, taskId: task.id, title: task.title },
            ...{ createdAt, events: [], unread: true },
          },
        ]
      : [];
  });
  return [
    ...older,
    ...all
      // A task that somebody works on says so itself.
      .filter((c) => c.events.length && launched.has(c.id))
      .map((c): ShownCompletion => {
        if (isOver(c)) return withoutTexts(c);
        const result = resultOf(c);
        return result && !isWritten(c) ? { ...c, comment: result.result } : c;
      }),
  ];
}

// There can be many that ended, so the pages ask for the whole texts of the one that they
// show.
function withoutTexts(value: Completion): ShownCompletion {
  const cut = (text: string) =>
    text.length > cutAt ? text.slice(0, cutAt - 1) + "…" : text;
  const events = value.events.map((e) =>
    e.kind === "finished"
      ? { ...e, result: cut(e.result) }
      : e.kind === "approved"
        ? { ...e, comment: cut(e.comment) }
        : e,
  );
  return isDeepStrictEqual(events, value.events)
    ? value
    : { ...value, events, cut: true };
}

// One of them with all its texts.
export function readCompletion(
  { completions, projects }: Launches & Pick<Stores, "completions">,
  id: string,
): Answer {
  const value = completions.get(id);
  return value && projects.list().some((p) => p.id === value.projectId)
    ? ok(value)
    : refuse(404, "This result is no longer available.");
}

export function createCompletions(
  services: Services,
  stores: Stores,
  {
    address,
    completed,
    lastSeen,
    launchFor,
    mergesFor,
    recent,
    start,
    talking,
    turnOf,
  }: {
    address: () => string;
    // Ducky completed a task by itself.
    completed: () => void;
    // An agent as its tool last listed it, and when. It costs no new list.
    lastSeen: (id: string) => { agent: Agent; at: number } | undefined;
    launchFor: (
      catalog: Catalog,
      request: ApprovedLaunch,
      how: Omit<Planning, "planned" | "approvedBot">,
    ) => ReturnType<Starting["begin"]>;
    // Whether the Chief of Staff completes the tasks, for an answer of this time.
    mergesFor: (sourceId: string, at: string) => boolean;
    // What the pages share.
    recent: () => Promise<Snapshot>;
    start: (
      run: Holder,
      starting: Starting,
      catalog: Catalog,
      checkedAt: number,
    ) => Promise<Next>;
    talking: Pick<ReturnType<typeof createTalking>, "message" | "ready">;
    turnOf: (record: Assignment | undefined, catalog: Catalog) => Promise<Turn>;
  },
) {
  const { bots, checks, completions, plans, projects, roadmaps, workflows } =
    stores;

  const note = (seen: Completion, event: CompletionEvent) =>
    completions.note(seen.id, seen, event);

  const ask = (
    seen: Completion,
    reason: string,
    more?: Pick<Event<"asked">, "digest" | "unwritten">,
  ) => note(seen, { kind: "asked", at: now(), reason, ...more });

  const hold = (seen: Completion, value: Completion["hold"]) => {
    if (!isDeepStrictEqual(seen.hold, value))
      completions.hold(seen.id, seen, value);
  };

  const isCurrent = (seen: Completion) => {
    const known = completions.get(seen.id);
    return !known?.restored && known?.events.length === seen.events.length;
  };

  // In the shape that a start of a workflow has.
  const holderOf = (value: Completion) => ({
    ...{ id: value.id, projectId: value.projectId, taskId: value.taskId },
    title: value.title,
    state: {
      ...{ kind: "waiting" as const, step: "final" as const },
      ...{ note: value.hold?.note, queue: value.hold?.queue },
    },
    goesOn: () => isCurrent(value),
  });

  // What a start says while it waits. One that failed asks the owner.
  function heldBy(value: Completion, next: Next, failed: string) {
    if (next.kind === "stopped") ask(value, `${failed} ${next.reason}`);
    if (next.kind === "waiting")
      hold(
        value,
        next.note || next.queue
          ? { note: next.note, queue: next.queue, you: next.you }
          : undefined,
      );
  }

  const others = ({ id, projectId, taskId }: Completion) =>
    projects
      .allAssignments()
      .filter(
        (a) =>
          a.taskId === taskId &&
          a.projectId === projectId &&
          a.requestId !== id &&
          a.workflow !== id &&
          !a.existingAgentId &&
          a.profile !== talkJob &&
          a.status !== "failed",
      );

  // The click that decided the end, and not the check.
  const clicked = ({ events }: Completion) => {
    const last = events.findLast(
      (e) => e.kind === "approved" || e.kind === "judged",
    );
    return last?.kind === "approved" ? last : undefined;
  };

  // Another agent began the task again after this one.
  function isReplaced(value: Completion) {
    const own = projects.assignment(value.id);
    return others(value).some(
      (a) => own && Date.parse(a.createdAt) > Date.parse(own.createdAt),
    );
  }

  // What else is planned or works on the task, so that it stays open.
  async function whyBusy(
    value: Completion,
    project: DuckyProject,
    catalog: Catalog,
  ): Promise<{ note: string; busy?: true } | undefined> {
    const { id, taskId } = value;
    const busy = (note: string) => ({ note, busy: true as const });
    if (
      roadmaps
        .list()
        .some(
          (r) =>
            r.state.kind === "running" &&
            r.steps.some(
              (s) =>
                s.launch.taskId === taskId &&
                s.launch.requestId !== id &&
                !isStepOver(s.state),
            ),
        )
    )
      return busy("Another step of the plan is about this task.");
    if (
      plans
        .list()
        .some((p) => p.request.taskId === taskId && !projects.assignment(p.id))
    )
      return busy("An agent is planned on this task.");
    // Its builder starts, or goes on, after the approval.
    if (waitingDesigns(stores).some((d) => d.taskId === taskId))
      return busy("A design of this task is not decided.");
    if (
      workflows
        .runs()
        .some((r) => r.taskId === taskId && r.id !== id && !r.dismissed)
    )
      return busy("Another workflow of this task is not finished.");
    const agentOf = (a: Assignment) =>
      catalog.agents.find(
        (x) => x.id === a.agentId || x.launchId === a.requestId,
      );
    if (
      others(value).some((a) => {
        const agent = agentOf(a);
        return agent
          ? ["running", "waiting"].includes(agent.status)
          : justLaunched(a);
      })
    )
      return busy("Another agent works on this task.");
    if (
      others(value).some(
        (a) =>
          !agentOf(a) &&
          !a.ended &&
          (silent(catalog, a.orchestrator) || hiddenIn(projects, catalog, a)),
      )
    )
      return busy("Ducky cannot check another agent of this task.");
    const paused = pausedReason(project, "code");
    if (paused) return { note: paused };
    const data = await recent().catch(() => undefined);
    if (!data || pullsProblem(data.errors, project.repository))
      return { note: noCode };
    // The pages leave out the ones of other people.
    const open = await services
      .readOpenPRs(project.repository)
      .catch(() => undefined);
    if (!open) return { note: noCode };
    const [pull] = taskPRs(taskId, {
      tasks: data.tasks,
      prs: [...data.prs, ...open],
    });
    if (pull) return busy(`#${pull.number} is open for this task.`);
  }

  // The words of an agent of the final check of this project, or why there is none.
  function checkerOf(project: DuckyProject) {
    const { final, on } = workflowOf(workflows.list(), project.sourceId);
    if (!final) return "This project has no final check. Read the result.";
    if (!on) return "The workflow of this project is off. Read the result.";
    const team = botsOf(bots.list(), project.sourceId);
    return chiefOf(team, project.sourceId, final) ?? noChief;
  }

  // Asks for the check in the conversation of the task.
  async function check(
    value: Completion,
    { requestId }: Event<"checking">,
    project: DuckyProject,
    catalog: Catalog,
    checkedAt: number,
  ) {
    const failed = "The Chief of Staff could not check the result.";
    const off = () => {
      const bot = checkerOf(project);
      return typeof bot === "string" ? bot : undefined;
    };
    const holder = holderOf(value);
    const to = await talking.ready(holder, step, off, catalog, checkedAt);
    if ("next" in to) return heldBy(value, to.next, failed);
    const bot = checkerOf(project);
    if (typeof bot === "string") return void ask(value, bot);
    const request: LaunchRequest = {
      ...{ requestId, projectId: project.id, taskId: value.taskId },
      ...{ profile: "result-checker", ...bot.settings, ...toTalk(to) },
      bot: { id: bot.id, instructions: bot.instructions },
      ...{ includeRelated: false, instructions: "" },
    };
    const prompt = launchPrompt(request, {
      ...{ agents: [], errors: {}, issues: [], prs: [] },
      tasks: services.writtenTasks(value.taskId),
      projects: [project],
    });
    const next = await start(
      holder,
      {
        ...{ step, requestId, orchestrator: request.orchestrator, off },
        ...{ agentId: to.agentId, talk: true as const },
        launcher: heardBy(to, projects),
        hold: (note) => wait(step, note),
        wasStarted: () => !!projects.assignment(requestId),
        begin: (gate) =>
          launchFor(
            catalog,
            { ...request, prompt },
            {
              ...{ gate, workflow: value.id },
              blocked: { title: value.title },
              // Each start has a new key, and only its hash is kept.
              fill(prompt) {
                const key = randomBytes(32).toString("base64url");
                checks.saveKey(requestId, hashOf(key));
                return talking.message(
                  ...([value.id, requestId, "result"] as const),
                  fillJudge(prompt, address(), key),
                );
              },
            },
          ),
      },
      catalog,
      checkedAt,
    );
    heldBy(value, next, failed);
  }

  // Sends the answer of the owner, or what the check found missing, to the agent.
  async function send(
    value: Completion,
    sent: Event<"sent">,
    record: Assignment,
    catalog: Catalog,
    checkedAt: number,
  ) {
    const agentId = record.agentId ?? record.existingAgentId;
    const agent = catalog.agents.find((a) => a.id === agentId);
    const failed = "Ducky could not send this answer.";
    if (!agent) {
      const isUnseen =
        silent(catalog, record.orchestrator) ||
        hiddenIn(projects, catalog, record);
      return isUnseen
        ? hold(value, { note: "Ducky cannot check the agent of this task." })
        : void ask(
            value,
            `${failed} Its agent is gone. Start another one on the task, or complete it.`,
          );
    }
    if (["running", "waiting"].includes(agent.status))
      return hold(value, { note: "The agent of this task still works." });
    const { orchestrator, provider } = record;
    const request: ApprovedLaunch = {
      ...{ requestId: sent.requestId, projectId: value.projectId },
      ...{ taskId: value.taskId, profile: "block-fixer" },
      ...{ orchestrator, provider: provider!, existingAgentId: agent.id },
      ...{ includeRelated: false, instructions: "" },
      // The whole message has no place in a record.
      prompt: "The answer to the agent of a task.",
    };
    const next = await start(
      holderOf(value),
      {
        ...{ step, requestId: sent.requestId, orchestrator },
        ...{ agentId: agent.id, launcher: undefined },
        hold: (note) => wait(step, note),
        off: () => undefined,
        wasStarted: () => !!projects.assignment(sent.requestId),
        begin: (gate) =>
          launchFor(catalog, request, {
            ...{ gate, workflow: value.id },
            blocked: { title: value.title, updatedAt: agent.updatedAt },
            fill() {
              const key = randomBytes(32).toString("base64url");
              completions.saveKey(value.id, hashOf(key));
              return fillEnd(
                goOnPrompt(sent, requestOf(record)),
                address(),
                key,
              );
            },
          }),
      },
      catalog,
      checkedAt,
    );
    heldBy(value, next, failed);
  }

  // The agent ended its turn without an answer. The one that writes code goes on as before.
  async function listen(
    value: Completion,
    record: Assignment,
    first: Assignment,
    catalog: Catalog,
  ) {
    const turn = await turnOf(record, catalog);
    if (isAtWork(turn) || turn.kind === "none") return;
    if ("rested" in turn && !turn.rested) return;
    if (!writesNoCode(requestOf(first))) {
      if (value.events.length)
        note(value, {
          ...{ kind: "over", at: now() },
          reason: "Its agent went on with the code.",
        });
      return;
    }
    note(value, {
      ...{ kind: "silent", at: now() },
      reason:
        turn.kind === "done"
          ? "Its agent ended without a result that Ducky can read. Read what it wrote."
          : `${"reason" in turn ? turn.reason : turn.note} Ducky has no result of it.`,
    });
  }

  // Whether somebody completed the task on its own page.
  const lastAsked = new Map<string, number>();
  async function wasCompleted(value: Completion) {
    if (Date.now() - (lastAsked.get(value.id) ?? 0) < askedEvery) return false;
    lastAsked.set(value.id, Date.now());
    // The lists have most of the tasks, so many results cost no request each.
    const listed = (await recent().catch(() => undefined))?.tasks.find(
      (t) => t.id === value.taskId,
    );
    if (listed) return !!listed.completed;
    const found = await services
      .readTaskState(value.taskId)
      .catch(() => undefined);
    return found?.state === "complete";
  }

  // Who completed a task that Ducky did not. What the owner wrote here ends only here.
  const outside = ({ taskId }: Completion) =>
    tasksOf(taskId).own ? "you" : "elsewhere";

  function complete(
    value: Completion,
    by: Event<"completed">["by"],
    comment?: string,
  ) {
    const done = note(value, { kind: "completed", at: now(), by, comment });
    if (done) endRun(value.id);
    return done;
  }

  // The workflow of a task that is over has nothing left. Until then it stays, because its
  // agent can still find something to change.
  function endRun(id: string) {
    const run = workflows.run(id);
    if (run && !run.dismissed)
      workflows.change(id, {
        state: {
          ...{ kind: "stopped", step: "code", at: now() },
          reason: "Its agent finished without a change.",
        },
        dismissed: true,
      });
  }

  // Why Ducky does not complete it by itself. Undefined when it can.
  async function whyYours(
    value: Completion,
    judged: Event<"judged">,
    project: DuckyProject,
  ): Promise<{ asks: string } | { wait: string } | undefined> {
    const { repository, sourceId } = project;
    const found = (why: string) => ({
      asks: `The check says that the result is complete: ${judged.reason} ${why}`,
    });
    const { completes, name, own } = tasksOf(value.taskId);
    if (own) return found("Read it, then choose Done.");
    if (!completes)
      return found(
        `Ducky never writes in ${name}, so complete the task there.`,
      );
    if (!mergesFor(sourceId, judged.at))
      return found("You complete the tasks of this project.");
    const { result } = resultOf(value)!;
    let titles: string[];
    try {
      titles = await readTitles(services, stores, recent, project);
    } catch {
      return { wait: `Ducky cannot check ${tasksIn(project.tasks).name}.` };
    }
    const leak = leakOf(result, [], titles);
    if (leak)
      return {
        asks: `The result has ${leak}, so Ducky does not publish it. Change the comment, then complete the task.`,
      };
    // A text of somebody else can be in it, and it would come from the account of the owner.
    if (!isWritten(value) && callsOut(result))
      return found(`${callsSomebody} Read the comment first.`);
    const commenter = await services
      .readCommenter(repository)
      .catch(() => undefined);
    if (!commenter) return { wait: noCode };
    if (commenter.audience === "public")
      return found("This repository is public, so you read the comment first.");
  }

  // Reads the issue again, then writes the comment and closes it. Each write is looked for
  // before it is done, so a restart or a lost answer never does it twice.
  async function close(
    value: Completion,
    project: DuckyProject,
    checkedAt: number,
  ) {
    const { events, id, taskId } = value;
    const decided = events.findLastIndex(
      (e) => e.kind === "approved" || e.kind === "judged",
    );
    const approved = clicked(value);
    const tried = events.slice(decided).findLast((e) => e.kind === "closing");
    const checked = events.findLast((e) => e.kind === "checking");
    if (plans.paused())
      return hold(value, {
        note: pausedNote,
        queue: { since: value.hold?.queue?.since ?? now(), by: "switch" },
      });
    const issue = await services.readTaskToClose(taskId).catch(() => undefined);
    if (!issue) return hold(value, { note: noCode });
    const by = approved ? "you" : "ducky";
    const found = await services
      .readTaskComments(taskId, value.createdAt)
      .catch(() => undefined);
    if (!found) return hold(value, { note: noCode });
    const own = found.filter((c) => c.body.includes(markerOf(id)));
    if (!issue.open) {
      if (complete(value, tried ? by : "elsewhere", own.at(-1)?.url) && tried)
        services.settleClosing(taskId, true);
      return;
    }
    if (issue.reopened && (tried || (!approved && !checked?.reopened)))
      return void ask(
        value,
        `Somebody opened this ${tasksOf(taskId).words.noun} again, so Ducky does not close it.`,
      );
    if (!approved && checked?.digest !== issue.digest)
      return void judge(value, issue);
    // The owner decided about the text that the check, or they themselves, read last.
    const read = events.findLast(
      (e) => (e.kind === "checking" || e.kind === "asked") && e.digest,
    );
    if (read && "digest" in read && read.digest !== issue.digest)
      return void ask(
        value,
        "The text of the task changed since the check. Read it again before you complete the task.",
        { digest: issue.digest },
      );
    if (tried && Date.now() - Date.parse(tried.at) > triesFor)
      return void ask(
        value,
        `${tasksOf(taskId).name} did not let Ducky complete this ${tasksOf(taskId).words.noun} in an hour. Complete it there, or try again.`,
      );
    const result = resultOf(value);
    const text = (approved ? approved.comment : (result?.result ?? "")).trim();
    const version = hashOf(text).slice(0, 16);
    let written = own.find((c) => c.body.includes(versionMark(version)))?.url;
    // What the owner writes comes after what the agent wrote itself.
    if (!written && result?.comment && !(approved && text)) {
      const commenter = await services
        .readCommenter(project.repository)
        .catch(() => undefined);
      if (!commenter) return hold(value, { note: noCode });
      written = found.find(
        (c) => c.url === result.comment && c.by === commenter.account,
      )?.url;
      // The page said that the result is there, so an empty field was no choice. Without a
      // click, `whyYours` relied on that comment too.
      const calls = callsOut(text);
      if (!written && (calls || (!text && isWritten(value))))
        return void ask(
          value,
          `The comment that its agent names is not on the task, or is not from your account. ${calls ? `${callsSomebody} ` : ""}Read the result, then complete the task.`,
          { unwritten: true },
        );
    }
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release)
      return hold(value, { note: "Ducky is restarting for an update." });
    try {
      // Nothing waits between these questions and the first write.
      if (
        !isCurrent(value) ||
        plans.paused() ||
        !projects.enabled().has(project.sourceId) ||
        Date.now() - checkedAt > 60_000
      )
        return;
      if (!tried && !note(value, { kind: "closing", at: now() })) return;
      const goesOn = () => !plans.paused() && isCurrent(completions.get(id)!);
      if (!written && text)
        written = await services.commentTask(
          taskId,
          signedComment(id, version, text),
        );
      if (!goesOn()) return;
      await services.closeTask(taskId);
      if (complete(completions.get(id)!, by, written)) {
        services.settleClosing(taskId, true);
        if (by === "ducky") completed();
      }
    } catch {
      hold(completions.get(id)!, {
        note: `${tasksOf(taskId).name} did not confirm that the ${tasksOf(taskId).words.noun} is completed. Ducky checks it again.`,
      });
    } finally {
      release();
    }
  }

  // The next check is about the text that the task has now.
  function judge(
    value: Completion,
    { digest, reopened }: { digest: string; reopened?: boolean },
  ) {
    if (timesJudged(value) >= judgeLimit)
      return ask(
        value,
        "The text of the task changed after each check. Read the result.",
      );
    return note(value, {
      ...{ kind: "checking", at: now(), requestId: randomUUID(), digest },
      ...(reopened && { reopened: true }),
    });
  }

  // Whether an agent that writes code really found nothing to change. Its workflow goes on
  // with what it left.
  async function leftNothing(value: Completion, catalog: Catalog) {
    const record = projects.assignment(value.id)!;
    if (writesNoCode(requestOf(record))) return true;
    if (isAtWork(await turnOf(record, catalog))) return false;
    const work = await hasWork(record);
    if (work === "gone") {
      ask(
        value,
        "The worktree of its agent is gone, so Ducky cannot tell if it left work there. Read the result.",
      );
      return false;
    }
    if (work === undefined) {
      hold(value, { note: "Ducky cannot check Git." });
      return false;
    }
    if (work) {
      note(value, {
        ...{ kind: "over", at: now() },
        reason: "Its agent left work in its worktree.",
      });
      return false;
    }
    return true;
  }

  // Undefined when Git cannot tell.
  async function hasWork({ projectId, workspaceId }: Assignment) {
    const project = projects.list().find((p) => p.id === projectId);
    if (!project || !workspaceId) return;
    try {
      const { git } = services;
      const tree = (await git.worktrees(project.sourceId)).get(workspaceId);
      if (!tree) return "gone";
      const found = await Promise.all([
        git.uncommitted(workspaceId),
        hasCode(project)
          ? git.beyondOrigin(workspaceId, tree.head)
          : countHere(git, project.sourceId, tree.head),
      ]);
      return found.some(Boolean);
    } catch {
      return;
    }
  }

  // True when newer work took its place.
  function replace(value: Completion) {
    if (!isReplaced(value)) return false;
    const done = note(value, {
      ...{ kind: "over", at: now() },
      reason: "Another agent began this task again.",
    });
    if (done) endRun(value.id);
    return done;
  }

  // The owner ended its workflow since the last thing that happened here.
  function wasStopped({ events, id }: Completion) {
    const run = workflows.run(id);
    const last = events.at(-1);
    return (
      !!last &&
      !!run?.dismissed &&
      run.state.kind === "stopped" &&
      !!run.state.at &&
      Date.parse(run.state.at) > Date.parse(last.at)
    );
  }

  // Whether its agent went on after its question, because the owner answered in its
  // conversation. The turn of the question has to end first.
  async function wasAnswered(value: Completion) {
    const last = lastEvent(value);
    const record = projects.assignment(answering(value));
    const id = record && agentIdOf(record);
    const seen = id ? lastSeen(id) : undefined;
    if (last?.kind !== "question" || !seen || seen.at <= Date.parse(last.at))
      return false;
    const works = ["running", "waiting"].includes(seen.agent.status);
    const { hold: known } = value;
    if (works) return !!known?.rested;
    const first = projects.assignment(value.id)!;
    if (known?.rested && !known.clean) return false;
    // A short turn is only seen by the code that it left.
    const work = writesNoCode(requestOf(first))
      ? undefined
      : await hasWork(first);
    if (known?.rested) return work === true;
    hold(value, { rested: true, ...(work === false && { clean: true }) });
    return false;
  }

  // Somebody can complete the task on its own page, or begin it again.
  async function look(id: string) {
    const value = completions.get(id);
    const project = projects.list().find((p) => p.id === value?.projectId);
    if (!value || !project || !rests(value) || value.restored) return;
    if (replace(value)) return;
    if (await wasAnswered(value))
      return void note(value, { kind: "answered", at: now() });
    if (pausedReason(project, "tasks")) return;
    if (await wasCompleted(value)) complete(value, outside(value));
  }

  async function goOn(id: string, catalog: Catalog, checkedAt: number) {
    const value = completions.get(id);
    const record = projects.assignment(id);
    const project = projects.list().find((p) => p.id === value?.projectId);
    if (!value || !record || !project || isOver(value)) return;
    // Its agent can still answer, and then it waits for the owner.
    if (value.restored && value.events.length) return;
    const state = completionState(value);
    if (state.kind === "working") {
      const last = projects.assignment(answering(value)) ?? record;
      return value.events.length || writesNoCode(requestOf(record))
        ? listen(value, last, record, catalog)
        : undefined;
    }
    if (replace(value)) return;
    if (wasStopped(value))
      return void note(value, { kind: "stopped", at: now() });
    const paused = pausedReason(project, "tasks");
    if (paused) return hold(value, { note: paused });
    if (state.kind === "sent") {
      const sent = projects.assignment(state.requestId);
      return sent
        ? listen(value, sent, record, catalog)
        : send(value, state, record, catalog, checkedAt);
    }
    if (clicked(value) && ["approved", "closing"].includes(state.kind)) {
      const busy = await whyBusy(value, project, catalog);
      return busy ? hold(value, busy) : close(value, project, checkedAt);
    }
    // The issue can be closed by a request whose answer was lost, which `close` finds.
    if (state.kind !== "closing" && (await wasCompleted(value)))
      return void complete(value, outside(value));
    if (state.kind === "back") {
      const same = completions.list().filter((c) => c.taskId === value.taskId);
      const times = same.reduce((sum, c) => sum + timesBack(c), 0);
      return void (times >= backLimit
        ? ask(
            value,
            `The check sent this task back ${backLimit} times already. It still misses something: ${state.reason}`,
          )
        : note(value, {
            ...{ kind: "sent", at: now(), by: "check", text: state.reason },
            requestId: randomUUID(),
          }));
    }
    if (state.kind === "checking") {
      const sent = projects.assignment(state.requestId);
      if (!sent) return check(value, state, project, catalog, checkedAt);
      const turn = await turnOf(sent, catalog);
      if (isAtWork(turn) || ("rested" in turn && !turn.rested)) return;
      // Once more, because a turn can fail for nothing.
      return void (timesJudged(value) < 2
        ? judge(value, state)
        : ask(
            value,
            "The Chief of Staff gave no answer about the result. Read it.",
          ));
    }
    if (!["finished", "complete", "closing"].includes(state.kind)) return;
    if (!(await leftNothing(value, catalog))) return;
    const busy = await whyBusy(value, project, catalog);
    if (busy) return hold(value, busy);
    if (state.kind === "finished") {
      const bot = checkerOf(project);
      if (typeof bot === "string") return void ask(value, bot);
      const digest = await readDigest(value).catch(() => undefined);
      return digest
        ? void judge(value, digest)
        : hold(value, { note: "Ducky cannot check the text of the task." });
    }
    const judged = value.events.findLast((e) => e.kind === "judged")!;
    const yours = await whyYours(value, judged, project);
    if (!yours) return close(value, project, checkedAt);
    return "asks" in yours
      ? void ask(value, yours.asks)
      : hold(value, { note: yours.wait });
  }

  async function readDigest({ taskId }: Completion) {
    if (tasksOf(taskId).completes) return services.readTaskToClose(taskId);
    const { digest } = await services.readTaskDetail(taskId);
    return digest ? { digest } : undefined;
  }

  const changed = () =>
    refuse(409, "This result changed. Refresh the page, then try again.");

  // The record of a task whose agent ended in an older release. It is kept once the owner
  // decided.
  function olderOne(id: string): Completion | undefined {
    const a = projects.assignment(id);
    if (!a?.taskId || !writesNoCode(requestOf(a))) return;
    const { createdAt, projectId, taskId } = a;
    return {
      ...{ id, projectId, taskId, title: taskName(taskId), createdAt },
      events: [],
    };
  }

  // Its agent was still at work at the last look, so there is nothing to ask its tool.
  function isWorking({ events, id }: Completion) {
    const agentId = projects.assignment(id)?.agentId;
    const seen = agentId ? lastSeen(agentId) : undefined;
    return !events.length && seen?.agent.status === "running";
  }

  return {
    // The ones that can still need something, whatever started them. Those that rest wait for
    // the owner, so they need no agent.
    open() {
      const all = completions
        .open()
        .filter((c) => !(c.restored && c.events.length));
      const moves = all.filter((c) => {
        const record = projects.assignment(c.id);
        return c.events.length
          ? !rests(c)
          : !!record && writesNoCode(requestOf(record)) && !isWorking(c);
      });
      return { moves, rest: all.filter((c) => c.events.length && rests(c)) };
    },
    // Whether the workflow of this launch leaves its agent to the end of the task.
    holds(id: string) {
      const value = completions.get(id);
      return !!value?.events.length && !isOver(value);
    },
    advance: goOn,
    look,
    handle: (request: CompletionRequest) =>
      alone("workflow " + request.id, async (): Promise<Answer> => {
        const known = completions.get(request.id);
        const value = known ?? olderOne(request.id);
        if (!value) return refuse(404, "This result is no longer available.");
        const unread = known ? undefined : true;
        const last = value.events.at(-1);
        // The answer to the first click may have been lost.
        if (request.type === "complete" && last?.kind === "completed")
          return ok();
        if (request.at !== seenAt(value) || isOver(value)) return changed();
        const can = choicesFor({ ...value, unread });
        const more = { restored: undefined };
        if (!can[request.type]) return changed();
        if (request.type === "complete") {
          const project = projects.list().find((p) => p.id === value.projectId);
          if (!project) return changed();
          let titles: string[] = [];
          try {
            titles = await readTitles(services, stores, recent, project);
          } catch {
            return refuse(
              502,
              `Ducky cannot check ${tasksIn(project.tasks).name}. Try again later.`,
            );
          }
          const leak = leakOf(request.comment, [], titles);
          if (leak)
            return refuse(409, `The comment has ${leak}. Take it out first.`);
        }
        if (!known) completions.add(value);
        return completions.note(value.id, value, eventFor(request, now()), more)
          ? ok()
          : changed();
      }),
  };
}
