// The starts of the bots with a job of the owner, from an answer or a click to the queue of
// the planned agents, and until their work is over.
import { randomUUID } from "node:crypto";
import { workId } from "../services/none/index.ts";
import { tasksOf } from "../services/index.ts";
import { isOver } from "../shared/completions.ts";
import { firstOf } from "../shared/launch.ts";
import { pullAt } from "../shared/links.ts";
import { pausedNote } from "../shared/plans.ts";
import {
  isOwnBot,
  mayBeClosed,
  readSubject,
  rightsOf,
  whyNotStart,
} from "../shared/own-bots.ts";
import { workText, type About } from "../shared/own-prompts.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { promptLimit, type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  type OwnQuestion,
  type OwnStart,
  type SavedEvent,
} from "../shared/schema/own-bots.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type Written } from "../shared/schema/written.ts";
import { isWritten, readTask, taskName } from "../shared/tasks.ts";
import { stable } from "../shared/team.ts";
import { toTask } from "../shared/written.ts";
import { findLinked } from "./linked.ts";
import { runsOn } from "./located.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { skillPath } from "./own-skills.ts";
import { now, type Proposing } from "./proposals.ts";
import { Refusal } from "./refusal.ts";
import { launchFor, onComputer, readTeam } from "./roadmaps-prepare.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { NotThere, Withheld } from "./sources/roles.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";
import { alone } from "./worktrees.ts";

// How often Ducky reads again what one that waits for its place depends on.
const readEvery = 5 * 60_000;

const withoutDesign = "A bot with a job of its own starts without a design.";

const preparing = "Ducky prepares it.";

const notRead = "Ducky could not read what it needs, and tries again.";

export type Wanted = Pick<OwnStart, "botId" | "by" | "on" | "why"> & {
  events: SavedEvent[];
  // A pull request that led to it is from a fork, or Ducky could not read that.
  fork?: boolean;
  // Its own one certainly is.
  onFork?: boolean;
};

// What the next check does with a start that has no agent yet.
type Prepared =
  | Extract<OwnStart["state"], { kind: "held" | "over" }>
  | Pick<OwnStart, "aloneOn" | "request" | "taskId">;

const over = (reason?: string): Extract<Prepared, { kind: "over" }> => ({
  ...{ kind: "over", at: now(), reason },
});

const held = (
  because: Extract<OwnStart["state"], { kind: "held" }>["because"],
  note: string,
): Extract<Prepared, { kind: "held" }> => ({ kind: "held", because, note });

// The title of its work is one line.
const plain = (value: string) =>
  value.replace(/[\p{Cc}\u2028\u2029]/gu, " ").trim();

const forkRefused =
  "A bot that changes code cannot start on a pull request from a fork.";

const midnight = () => new Date().setHours(0, 0, 0, 0);

const times = (count: number) => (count === 1 ? "once" : `${count} times`);

export function createOwnStarts({
  directory,
  services,
  stores,
  turnOf,
}: {
  directory: Directory;
  services: Services;
  stores: Stores;
  turnOf: Proposing["turnOf"];
}) {
  const { bots, completions, ownBots, plans, projects, workflows, written } =
    stores;
  const { starts } = ownBots;
  // When each one was last prepared, and with which bot.
  const prepared = new Map<string, { at: number; bot: string }>();

  const botOf = (id: string) => bots.list().find((b) => b.id === id);

  const turn = <T>(id: string, work: () => Promise<T>) =>
    alone("own start " + id, work);

  // Whether an agent has it, or may have it. Then only the queue says what became of it.
  const isLaunched = ({ id, request }: OwnStart) =>
    !!projects.assignment(request ? firstOf(request).requestId : id);

  // Ends one that has no agent. Nobody works on its text then.
  function give(start: OwnStart, reason: string) {
    prepared.delete(start.id);
    if (start.taskId) written.remove(start.taskId);
    starts.save({ ...start, request: undefined, state: over(reason) });
  }

  // The only function that saves a start, for an answer and for a click. Gives the reason of
  // each one that does not start, in their order. With a question, all of it is one change.
  function addStarts(
    project: Pick<DuckyProject, "id" | "sourceId">,
    wanted: Wanted[],
    question?: OwnQuestion,
  ): (string | undefined)[] {
    const known = bots.list();
    const open: Pick<OwnStart, "botId" | "on">[] = starts.open();
    const used = new Map<string, Set<number>>();
    const added: OwnStart[] = [];
    const refused: { bot: string; why: string }[] = [];
    const reasons = wanted.map((one) => {
      const { botId, by, events, fork, on, onFork, why } = one;
      const bot = known.find((b) => b.id === botId);
      const usedBy = used.get(botId) ?? ownBots.usedBy(botId);
      used.set(botId, usedBy);
      const reason =
        whyNotStart({
          ...{ bot, events, on, open, used: usedBy },
          sourceId: project.sourceId,
        }) ?? (onFork && bot!.job!.writes ? forkRefused : undefined);
      if (reason) {
        refused.push({ bot: botId, why: reason });
        return reason;
      }
      // Anybody can have written the text of a script.
      const isToldToWrite =
        bot!.job!.writes && events.some((e) => e.kind === "script");
      const asks =
        by === "chief" && (bot!.job!.asks || !!fork || isToldToWrite);
      const start: OwnStart = {
        ...{ id: randomUUID(), projectId: project.id, botId, on, by, why },
        events: events.map((e) => e.id),
        causes: [...new Set([...events.flatMap((e) => e.causes), botId])],
        sources: [...new Set(events.flatMap((e) => e.task ?? []))],
        fork: fork || undefined,
        createdAt: now(),
        state: asks ? { kind: "asks" } : held("unread", preparing),
      };
      added.push(start);
      open.push(start);
      for (const { id } of events) usedBy.add(id);
      return undefined;
    });
    const { answer } = question ?? {};
    ownBots.take(
      added,
      question && answer
        ? {
            ...question,
            answer: {
              starts: answer.starts.filter((_, i) => !reasons[i]),
              no: [...answer.no, ...refused],
            },
          }
        : question,
    );
    return reasons;
  }

  // What the code service says about this pull request. Undefined when it has none.
  const readPull = async (project: DuckyProject, number: number) =>
    (
      await services
        .readOutcomes(project.repository, [number], () => {
          throw Error("An old answer is not enough");
        })
        .get(number)
    )?.at(0);

  // Which of these pull requests are from a fork. Without a value, Ducky could not read it.
  const readForks = async (project: DuckyProject, pulls: number[]) =>
    new Map(
      await Promise.all(
        [...new Set(pulls)].map(async (pull) => {
          const found = await readPull(project, pull).catch(() => undefined);
          return [pull, found?.isCrossRepository] as const;
        }),
      ),
    );

  // Its task as it is now. Undefined when nobody can read it any more.
  const readReal = (id: string, project: DuckyProject) =>
    services
      .readTaskDetail(id, project.repository, project.tasks)
      .catch((error: unknown) => {
        if (
          error instanceof NotThere ||
          error instanceof Withheld ||
          (error instanceof Refusal && error.status !== 502)
        )
          return undefined;
        throw error;
      }) as Promise<Task | undefined>;

  // Why it cannot start now, as far as Ducky knows without asking anybody.
  function holdOf(start: OwnStart, bot: Bot & { job: object }) {
    if (ownBots.paused().includes(bot.id))
      return held("paused", "This bot is paused.");
    if (start.by === "you") return;
    const { perDay } = bot.job!;
    const planned = starts
      .open()
      .filter(
        (s) =>
          s.id !== start.id &&
          s.botId === bot.id &&
          s.by === "chief" &&
          s.state.kind === "planned",
      ).length;
    if (ownBots.starts.startedSince(bot.id, midnight()) + planned >= perDay)
      return held(
        "limit",
        `It started ${times(perDay)} today. It goes on tomorrow.`,
      );
  }

  // The launch of a start, or why it has none now. It throws when something did not answer.
  async function build(
    start: OwnStart,
    bot: Bot,
    project: DuckyProject,
  ): Promise<Prepared> {
    const { by, events, id, on, sources, why } = start;
    let { fork } = start;
    const job = bot.job!;
    const path =
      job.skill && (await skillPath(services, stores, project, job.skill));
    if (job.skill && !path)
      return over(
        `The skill ${job.skill} is not in the default branch any more.`,
      );
    const subject = readSubject(on);
    let about: About | undefined;
    let real: Task | undefined;
    let name = "Project";
    if (subject?.place === "task") {
      real = await readReal(subject.task, project);
      if (!real) return over("Ducky cannot read its task any more.");
      if (real.completed && !mayBeClosed({ by }, ownBots.events(events)))
        return over("Its task was closed before the bot started.");
      about = { task: subject.task };
      // The title of somebody else is not a text of the owner.
      name =
        tasksOf(subject.task).words.short?.(subject.task) ??
        (isWritten(subject.task) ? real.title : taskName(subject.task));
    } else if (subject?.place === "pull") {
      const { pull } = subject;
      const found = await readPull(project, pull);
      if (!found) return over("Ducky cannot read its pull request any more.");
      // Without an answer about its origin, it counts as a fork.
      if (found.isCrossRepository !== false) fork = true;
      if (found.isCrossRepository !== false && job.writes)
        return over(forkRefused);
      about = { pull, url: pullAt(project.repository, pull) };
      name = "#" + pull;
    }
    const waits = holdOf(start, bot as Bot & { job: object });
    if (waits) return waits;
    const team = await readTeam(services, stores, project);
    const work: Written = {
      id: start.taskId ?? workId(randomUUID()),
      ...{ projectId: project.id, sourceId: project.sourceId },
      title: plain(`${bot.name} · ${name}`).slice(0, 200),
      text: workText({ about, bot, fork, path, why }),
      ...(real && { about: real.id }),
      ...{ sources: sources?.length ? sources : undefined, fork },
      createdAt: start.createdAt,
      // The owner can end it before it starts.
      doneAt: start.taskId ? written.get(start.taskId)?.doneAt : undefined,
    };
    // Its ID comes first, so that an event about this work always finds its start.
    if (!start.taskId) starts.save({ ...starts.get(id)!, taskId: work.id });
    written.save(work);
    const request = launchFor(
      {
        ...{ projectId: project.id, taskId: work.id, profile: rightsOf(job) },
        ...onComputer(runsOn(projects, project).computer),
        ...bot.settings,
        // The text of the work has the job, for every agent that reads it.
        bot: { id: bot.id, instructions: "" },
        ...{ includeRelated: false, instructions: "" },
      },
      team,
      {
        known: start.request ?? { requestId: id },
        tasks: [toTask(work)],
        without: withoutDesign,
      },
    );
    return {
      ...{ taskId: work.id, request: withReal(request, real) },
      aloneOn: job.writes && real && !real.completed ? real.id : undefined,
    };
  }

  // No command can read a task that only Ducky has, so its text goes with the prompt.
  function withReal(request: ApprovedLaunch, real?: Task): ApprovedLaunch {
    if (!real || !isWritten(real.id)) return request;
    const text = readTask(real.id, services.writtenTasks(real.id));
    return {
      ...request,
      prompt: `${request.prompt}\n${text}`.slice(0, promptLimit.written),
    };
  }

  // Brings one without an agent as near to its start as it can be now.
  async function prepare(id: string, catalog: Catalog) {
    const start = starts.get(id);
    if (!start) return;
    const { state } = start;
    if (state.kind === "planned" && state.plan.kind === "stopped") {
      const { reason } = state.plan;
      if (!isLaunched(start)) return give(start, reason);
      return starts.save({ ...start, state: over(reason) });
    }
    if (isLaunched(start)) return;
    if (
      state.kind !== "held" &&
      !(state.kind === "planned" && state.plan.kind === "waiting")
    )
      return;
    const bot = botOf(start.botId);
    if (!bot || bot.deleted || !isOwnBot(bot))
      return give(start, "The bot was deleted.");
    // One that waits for the owner or for tomorrow costs no read.
    const waits = holdOf(start, bot as Bot & { job: object });
    if (waits && state.kind === "held" && state.because === waits.because)
      return;
    const last = prepared.get(id);
    const shape = stable(bot);
    if (
      !waits &&
      state.kind === "planned" &&
      last?.bot === shape &&
      Date.now() - last.at < readEvery
    )
      return;
    if (!projects.list().some((p) => p.id === start.projectId))
      return give(start, "Its project is not in Ducky any more.");
    const project = findLinked(projects, catalog, start.projectId);
    const next: Prepared =
      "status" in project
        ? held("unread", project.body.error)
        : await build(start, bot, project).catch((error: unknown) =>
            error instanceof Refusal && error.status !== 502
              ? held("unread", error.message)
              : held("unread", notRead),
          );
    // A click can have ended it meanwhile, and an agent can have it.
    const current = starts.get(id);
    if (!current || isLaunched(current)) return;
    if (stable(current.state) !== stable(state)) return;
    if ("kind" in next) {
      if (next.kind === "over") return give(current, next.reason!);
      // What its place depends on can fail once, and it keeps its rank.
      if (state.kind === "planned" && next.because === "unread") return;
      if (stable(next) !== stable(state))
        starts.save({ ...current, state: next });
      return;
    }
    prepared.set(id, { at: Date.now(), bot: shape });
    starts.save({
      ...{ ...current, ...next },
      plannedAt: state.kind === "planned" ? current.plannedAt : now(),
      state:
        state.kind === "planned"
          ? state
          : { kind: "planned", plan: { kind: "waiting" } },
    });
  }

  // Whether nothing of this start goes on any more.
  async function isEnded({ id, taskId }: OwnStart, catalog: Catalog) {
    // The owner or a merge ended its work.
    if (taskId && written.get(taskId)?.doneAt) return true;
    const run = workflows.run(id);
    if (run) return !!run.result || !!run.dismissed;
    const completion = completions.get(id);
    if (completion?.events.length) return isOver(completion);
    return !isAtWork(await turnOf(projects.assignment(id), catalog));
  }

  async function follow(id: string, catalog: Catalog) {
    const start = starts.get(id);
    if (start?.state.kind !== "working") return;
    if (await isEnded(start, catalog)) starts.save({ ...start, state: over() });
  }

  const click = (request: { bot: string; on: string }) =>
    alone("own click " + request.bot, async (): Promise<Answer> => {
      const { bot: botId, on } = request;
      const bot = botOf(botId);
      const project = projects.list().find((p) => p.sourceId === bot?.sourceId);
      if (!bot || !project)
        return refuse(409, "This bot is not in the project any more.");
      const [reason] = addStarts(project, [
        { ...{ botId, on, by: "you" }, why: "You started it.", events: [] },
      ]);
      if (reason) return refuse(409, reason);
      const start = starts
        .open()
        .find((s) => s.botId === botId && s.on === on)!;
      await turn(start.id, async () => prepare(start.id, await directory()));
      const { state } = starts.get(start.id)!;
      if (state.kind === "over") return refuse(409, state.reason!);
      return ok(plans.paused() ? { note: pausedNote } : undefined);
    });

  // The answer of the owner to one that asks, or that nobody confirmed.
  const answerAsk = (id: string, allow: boolean) =>
    turn(id, async (): Promise<Answer> => {
      const start = starts.get(id);
      if (!start) return refuse(404, "This start is not there any more.");
      const { state } = start;
      if (allow) {
        if (state.kind !== "asks")
          return state.kind === "over"
            ? refuse(409, "This start is over.")
            : ok();
        starts.save({ ...start, state: held("unread", preparing) });
        await prepare(id, await directory());
        return ok();
      }
      if (state.kind === "over") return ok();
      const isUnsure =
        state.kind === "planned" && state.plan.kind === "unconfirmed";
      if (isUnsure) {
        // Its agent can work, so its text stays.
        starts.save({
          ...start,
          state: over("Nobody knows if it started. You closed it."),
        });
        return ok();
      }
      if (state.kind === "working" || isLaunched(start))
        return refuse(409, "This agent already started. Stop it instead.");
      give(start, "You did not start it.");
      return ok();
    });

  return {
    ...{ addStarts, answerAsk, click, readForks },
    // Prepares those without an agent, and ends those whose work is over.
    async tick(listed: Directory) {
      const open = starts.open();
      if (!open.length) return;
      const catalog = await listed();
      for (const { id } of open)
        await turn(id, async () => {
          await follow(id, catalog);
          await prepare(id, catalog);
        });
    },
    // A paused bot starts nothing more, also what waits for its place.
    pause(botId: string, paused: boolean): Answer {
      const bot = botOf(botId);
      if (!bot || bot.deleted || !isOwnBot(bot))
        return refuse(404, "This bot is not there any more.");
      ownBots.setPaused(botId, paused);
      if (paused)
        for (const start of starts.open())
          if (
            start.botId === botId &&
            start.state.kind === "planned" &&
            start.state.plan.kind === "waiting" &&
            !isLaunched(start)
          )
            starts.save({
              ...start,
              state: held("paused", "This bot is paused."),
            });
      return ok();
    },
    // The bot was deleted.
    endFor(botId: string) {
      for (const start of starts.open())
        if (
          start.botId === botId &&
          start.state.kind !== "working" &&
          !isLaunched(start)
        )
          give(start, "The bot was deleted.");
    },
  };
}

export type OwnStarts = ReturnType<typeof createOwnStarts>;
