// The question to the Chief of Staff of a project: which bots with a job of the owner start
// now. No model is asked without a new event, or without a bot that has a sentence. The answer
// is all that it can do. `own-starts.ts` does the rest.
import { randomUUID } from "node:crypto";
import { chiefOf, noChief } from "../shared/blocked.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import {
  isListening,
  isOwnBot,
  readSubject,
  mostEvents,
  mostStarts,
  ownTimes,
  subjectOf,
  subjectsFor,
  trialEvents,
} from "../shared/own-bots.ts";
import { chooserPrompt, type ChooserFacts } from "../shared/own-prompts.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type OwnAnswer,
  type OwnBotsRequest,
  type OwnQuestion,
  type OwnTrial,
  type SavedEvent,
  type ShownOwnBots,
} from "../shared/schema/own-bots.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { pausedReason } from "../shared/services.ts";
import { stable } from "../shared/team.ts";
import { clearWorktree } from "./bug-tests-worktrees.ts";
import { defaultCommit } from "./compass-files.ts";
import { type createCosts } from "./costs.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { findLinked } from "./linked.ts";
import { rootAt, runsOn } from "./located.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type OwnStarts } from "./own-starts.ts";
import {
  now,
  requestFor,
  startMarked,
  whyOver,
  type Proposing,
} from "./proposals.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Held, type Slots } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";
import { alone } from "./worktrees.ts";

type Asked = OwnQuestion["bots"][number];

type Try = Omit<Extract<OwnBotsRequest, { type: "try" }>, "type">;

const nothing = "Nothing happened in the last 7 days.";

const unread = "Ducky could not check everything that it needs.";

const over = () =>
  refuse(
    401,
    "This question is over, so its answer changes nothing. Stop here.",
  );

const isOpen = ({ state }: OwnQuestion) =>
  state.kind === "waiting" || state.kind === "working";

// Whether nobody answered it, and nobody asked again.
const isUnrepeated = (last?: OwnQuestion) =>
  last?.state.kind === "failed" && !last.again;

// Whether the time for its answer is over.
const isLate = (at: string) => Date.now() - Date.parse(at) >= ownTimes.answers;

// Each problem of an answer, so that the agent can correct it.
export function problemsOf(
  { bots, events: asked, subjects }: OwnQuestion,
  { no, starts }: OwnAnswer,
  events: SavedEvent[],
): string[] {
  const known = new Map(bots.map((b) => [b.id, b]));
  const about = new Map(events.map((e) => [e.id, e]));
  const problems = new Set<string>();
  for (const { bot } of [...starts, ...no])
    if (!known.has(bot)) problems.add(`The bot ${bot} is not in the question.`);
  for (const { id } of bots) {
    const yes = starts.filter((s) => s.bot === id);
    const refused = no.filter((n) => n.bot === id).length;
    if (yes.length && refused)
      problems.add(`The bot ${id} is in starts and in no.`);
    if (!yes.length && !refused)
      problems.add(`The bot ${id} is not in starts and not in no.`);
    if (refused > 1) problems.add(`The bot ${id} is more than once in no.`);
    if (yes.length > mostStarts)
      problems.add(`The bot ${id} has more than ${mostStarts} starts.`);
    if (new Set(yes.map((s) => s.on)).size < yes.length)
      problems.add(`The bot ${id} starts twice on the same subject.`);
  }
  for (const { bot, events: fitting, on } of starts) {
    const { on: place } = known.get(bot) ?? {};
    if (!place) continue;
    if (!subjects[bot]?.includes(on)) {
      problems.add(`"${on}" is not in the subjects of the bot ${bot}.`);
      continue;
    }
    for (const id of fitting) {
      const event = asked.includes(id) ? about.get(id) : undefined;
      if (!event) problems.add(`The event ${id} is not in the question.`);
      else if (subjectOf(event, place) !== on)
        problems.add(`The event ${id} is not about "${on}".`);
    }
  }
  return [...problems];
}

export function createOwnQuestion(
  deps: Proposing & {
    stores: Pick<
      Stores,
      "bots" | "checks" | "designs" | "projects" | "workflows"
    > &
      Pick<Stores, "kept" | "ownBots" | "plans">;
    costs: Pick<ReturnType<typeof createCosts>, "readLaunches">;
    slots: Pick<Slots, "away" | "held">;
    ownStarts: Pick<OwnStarts, "addStarts" | "readForks">;
  },
) {
  const { costs, directory, ownStarts, services, slots, stores, turnOf } = deps;
  const { bots, checks, ownBots, plans, projects, workflows } = stores;
  const { questions, starts } = ownBots;
  // The projects where a trial starts now. A click can take long, and holds up nobody.
  const trying = new Set<string>();

  const turn = <T>(projectId: string, work: () => Promise<T>) =>
    alone("own question " + projectId, work);

  const chiefIn = (sourceId: string) =>
    chiefOf(
      bots.list(),
      sourceId,
      workflowOf(workflows.list(), sourceId).final,
    );

  // Saves a new state, unless it changed since `from`.
  function change(
    id: string,
    from: OwnQuestion["state"]["kind"],
    value: Partial<OwnQuestion>,
  ) {
    const question = questions.get(id);
    if (question?.state.kind !== from) return false;
    questions.save({ ...question, ...value });
    return true;
  }

  const fail = (
    id: string,
    from: OwnQuestion["state"]["kind"],
    reason: string,
  ) => change(id, from, { state: { kind: "failed", at: now(), reason } });

  // The events that a bot can start for. Its own work and an earlier start take one away.
  function freeFor(bot: Pick<Asked, "id" | "on">, events: SavedEvent[]) {
    const used = ownBots.usedBy(bot.id);
    return events.filter(
      (e) =>
        !e.causes.includes(bot.id) && !used.has(e.id) && subjectOf(e, bot.on),
    );
  }

  // The bots of a question, as they are now.
  const askedOf = (listening: Bot[]) =>
    listening.flatMap((bot) =>
      isOwnBot(bot)
        ? {
            ...{ id: bot.id, name: bot.name, when: bot.job.when! },
            ...{ on: bot.job.on, writes: bot.job.writes },
          }
        : [],
    );

  function questionOf(
    projectId: string,
    asked: Asked[],
    events: SavedEvent[],
    more: Pick<OwnQuestion, "again" | "trial"> = {},
  ): OwnQuestion | undefined {
    const found = asked
      .map((bot) => ({ bot, free: freeFor(bot, events) }))
      .filter(({ free }) => free.length);
    if (!found.length) return;
    const fitting = new Set(found.flatMap(({ free }) => free.map((e) => e.id)));
    return {
      ...{ id: randomUUID(), projectId, createdAt: now(), ...more },
      events: events.flatMap((e) => (fitting.has(e.id) ? e.id : [])),
      bots: found.map(({ bot }) => bot),
      subjects: Object.fromEntries(
        found.map(({ bot, free }) => [bot.id, subjectsFor(bot, free)]),
      ),
      state: { kind: "waiting" },
    };
  }

  function factsOf(question: OwnQuestion): ChooserFacts {
    const events = ownBots.events(question.events);
    const since = Date.now() - ownTimes.counts;
    return {
      ...{ events, now: now() },
      bots: question.bots.map((bot) => {
        const past = starts.by(bot.id, 20).map((s) => ({
          isOver: s.state.kind === "over",
          startedAt: s.startedAt,
          said: { on: s.on, why: s.why, at: s.startedAt ?? s.createdAt },
        }));
        return {
          ...bot,
          subjects: question.subjects[bot.id],
          events: freeFor(bot, events).map((e) => e.id),
          now: past.flatMap((p) => (p.isOver ? [] : p.said)),
          lately: past.flatMap((p) =>
            p.isOver && p.startedAt && Date.parse(p.startedAt) >= since
              ? p.said
              : [],
          ),
        };
      }),
    };
  }

  // Starts the agent of one that waits. `Held` when it goes on waiting.
  async function start(
    { id, state, trial }: OwnQuestion,
    project: DuckyProject,
    catalog: Catalog,
    chief: Bot,
  ): Promise<Held | Answer> {
    const { computer } = runsOn(projects, project);
    const request = requestFor("start-chooser", id, project.id, chief);
    const heldNow = () =>
      trial
        ? undefined
        : slots.held(catalog, {
            ...{ id, launcher: request, owner: id, computer },
            sourceId: project.sourceId,
          });
    const before = heldNow();
    if (before) return before;
    const commit = await defaultCommit(services, rootAt(projects, project));
    if (!commit) return refuse(502, unread);
    const answer = await startMarked(
      ...([deps, request, project, catalog] as const),
      {
        begins: () =>
          questions.get(id)?.state.kind === "working" ||
          change(id, "waiting", {
            ...{ commit, state: { kind: "working", at: now() } },
          }),
        gives: () => void change(id, "working", { state }),
        fill(prompt, address, key) {
          const facts = withoutAddresses(
            factsOf(questions.get(id)!),
          ) as ChooserFacts;
          return `${prompt}\n${chooserPrompt({ ...facts, address, key })}`;
        },
        queued: trial
          ? undefined
          : {
              held: heldNow,
              since: state.kind === "waiting" ? state.queue?.since : undefined,
            },
      },
    );
    // A new worktree can take minutes, and they do not count for the agent.
    if ("status" in answer && answer.status === 200)
      change(id, "working", { state: { kind: "working", at: now() } });
    return answer;
  }

  async function advance(question: OwnQuestion, catalog: Catalog) {
    const { createdAt, id, projectId, state, trial } = question;
    if (state.kind !== "waiting") return;
    // Its click is over.
    if (trial) return fail(id, "waiting", "The start was interrupted.");
    const known = projects.list().find((p) => p.id === projectId);
    const listening = bots
      .list()
      .filter(
        (b) =>
          question.bots.some((asked) => asked.id === b.id) &&
          isListening(b, ownBots.paused()),
      );
    // The owner can change a bot while the question waits.
    const fresh = questionOf(
      ...([projectId, askedOf(listening)] as const),
      ownBots.events(question.events),
    );
    if (
      !known ||
      !fresh ||
      Date.now() - Date.parse(createdAt) >= ownTimes.counts
    )
      return questions.remove(id);
    const { bots: asked, events, subjects } = fresh;
    if (stable(asked) !== stable(question.bots))
      change(id, "waiting", { bots: asked, events, subjects });
    const since = state.queue?.since ?? now();
    const wait = ({ note, ...queue }: Pick<Held, "note"> & Partial<Held>) =>
      change(id, "waiting", {
        state: { kind: "waiting", note, queue: { since, ...queue } },
      });
    const silent = slots.away(catalog, runsOn(projects, known).computer);
    if (silent) return wait(silent);
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project) return wait({ note: project.body.error });
    const paused = pausedReason(project, "code");
    if (paused) return wait({ note: paused });
    const chief = chiefIn(project.sourceId);
    if (!chief) return questions.remove(id);
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait({ note: "Ducky is restarting for an update." });
    try {
      const answer = await start(question, project, catalog, chief);
      if ("note" in answer) wait(answer);
      else if (answer.status !== 200) {
        const { error } = answer.body as { error: string };
        if (answer.status === 502) wait({ note: error });
        else fail(id, "waiting", error);
      }
    } catch {
      wait({ note: unread });
    } finally {
      release();
    }
  }

  // Ends one that nobody answers any more.
  async function follow({ id, state }: OwnQuestion, catalog: Catalog) {
    if (state.kind !== "working") return;
    const reason =
      whyOver(await turnOf(projects.assignment(id), catalog)) ??
      (isLate(state.at)
        ? "The Chief of Staff did not answer in 5 minutes."
        : undefined);
    // An answer that came meanwhile wins.
    if (reason) fail(id, "working", reason);
  }

  // Removes the worktree of one that is over, once its agent is at rest.
  async function clear(question: OwnQuestion, catalog: Catalog) {
    const { commit, id, projectId } = question;
    const done = () => questions.save({ ...questions.get(id)!, cleared: true });
    const launch = projects.assignment(id);
    const project = projects.all().find((p) => p.id === projectId);
    if (!launch || !commit || !project) return done();
    const found = await turnOf(launch, catalog);
    if (isAtWork(found) || (found.kind === "done" && !found.rested)) return;
    // A tool forgets an agent with its worktree, and then nobody can read its cost.
    if (!(await costs.readLaunches([id]))) return;
    if (await clearWorktree(services, stores, catalog, project, id, commit))
      done();
  }

  // Saves the next question of a project, when there is one to ask.
  function ask(project: DuckyProject, catalog: Catalog) {
    const listening = bots
      .list()
      .filter(
        (b) =>
          b.sourceId === project.sourceId && isListening(b, ownBots.paused()),
      );
    const last = questions.latest(project.id).at(0);
    if (last && isOpen(last)) return;
    const link = findLinked(projects, catalog, project.id);
    if (
      plans.paused() ||
      "status" in link ||
      pausedReason(link, "code") ||
      slots.away(catalog, runsOn(projects, project).computer)
    )
      return;
    const asked = askedOf(listening);
    const since = Date.now() - ownTimes.counts;
    if (last && isUnrepeated(last)) {
      const events = ownBots
        .events(last.events)
        .filter((e) => Date.parse(e.at) >= since);
      const repeat = questionOf(
        project.id,
        asked.filter((bot) => last.bots.some((b) => b.id === bot.id)),
        ...([events, { again: last.id }] as const),
      );
      if (repeat) return ownBots.ask(repeat);
    }
    if (last && Date.now() - Date.parse(last.createdAt) < ownTimes.between)
      return;
    const events = ownBots.eventsAfter(project.id, {
      ...{ after: ownBots.cursor(project.id), most: mostEvents, since },
    });
    if (!events.length) return;
    const cursor = events.at(-1)!.id;
    const question = questionOf(project.id, asked, events);
    if (question) ownBots.ask(question, cursor);
    else ownBots.setCursor(project.id, cursor);
  }

  // Whether a question could matter now. Without one, a new bot never gets old events.
  function isReady(project: DuckyProject) {
    const newest = ownBots.newestEvent(project.id);
    const paused = ownBots.paused();
    if (
      chiefIn(project.sourceId) &&
      bots
        .list()
        .some((b) => b.sourceId === project.sourceId && isListening(b, paused))
    )
      return (
        newest > ownBots.cursor(project.id) ||
        isUnrepeated(questions.latest(project.id).at(0))
      );
    if (newest > ownBots.cursor(project.id))
      ownBots.setCursor(project.id, newest);
    return false;
  }

  const send = async (id: string, value: OwnAnswer): Promise<Answer> => {
    const sent = hashOf(stable(value));
    // The first answer counts. The same one again is a retry after a lost response.
    const known = () => {
      const question = questions.get(id);
      if (question?.state.kind !== "answered") return;
      return question.sent === sent
        ? ok()
        : refuse(409, "Ducky already has another answer to this question.");
    };
    const waiting = () => {
      const question = questions.get(id);
      return question?.state.kind === "working" && !isLate(question.state.at)
        ? question
        : undefined;
    };
    const before = known();
    if (before) return before;
    const question = waiting();
    if (!question) return over();
    // Whoever has the key of an agent that ended is not that agent.
    if (!isAtWork(await turnOf(projects.assignment(id), await directory())))
      return over();
    const problems = problemsOf(
      ...([question, value, ownBots.events(question.events)] as const),
    );
    if (problems.length) return refuse(400, problems.join(" "));
    const project = projects.list().find((p) => p.id === question.projectId);
    if (!project) return over();
    const wanted = value.starts.map(({ bot, events, on, why }) => {
      const about = readSubject(on);
      const own = about?.place === "pull" ? about.pull : undefined;
      const found = ownBots.events(events);
      const pulls = [own, ...found.map((e) => e.pull)].filter(
        (pull) => pull !== undefined,
      );
      return {
        botId: bot,
        by: "chief" as const,
        on,
        why,
        events: found,
        own,
        pulls,
      };
    });
    const forks = question.trial
      ? new Map<number, boolean | undefined>()
      : await ownStarts.readForks(
          project,
          wanted.flatMap((w) => w.pulls),
        );
    // Something can have happened while the tools answered.
    const meanwhile = known();
    if (meanwhile) return meanwhile;
    const open = waiting();
    if (!open) return over();
    const answered: OwnQuestion = {
      ...{ ...open, answer: value, sent },
      state: { kind: "answered", at: now() },
    };
    // Nothing of a trial reaches the only function that starts a bot.
    if (open.trial) questions.save(answered);
    else
      ownStarts.addStarts(
        project,
        wanted.map(({ own, pulls, ...start }) => ({
          ...start,
          fork: pulls.some((pull) => forks.get(pull) !== false),
          onFork: own !== undefined && !!forks.get(own),
        })),
        answered,
      );
    return ok();
  };

  // The last question of each project, when nobody answered it twice.
  const failedIn = (visible: DuckyProject[]): ShownOwnBots["failed"] =>
    visible.flatMap(({ id: projectId }) => {
      const last = questions
        .latest(projectId, 5)
        .find((q) => q.answer || (q.again && q.state.kind === "failed"));
      return last?.state.kind === "failed"
        ? { projectId, at: last.state.at, reason: last.state.reason }
        : [];
    });

  return {
    receive: send,
    // The question of this key. For some minutes also one with an answer, for a retry.
    findStarter(key: string): string | undefined {
      const id = checks.ownerOf(hashOf(key));
      const { state } = (id && questions.get(id)) || {};
      return state?.kind === "working" ||
        (state?.kind === "answered" && !isLate(state.at))
        ? id
        : undefined;
    },
    async tick() {
      const live = questions.open();
      const ready = projects.list().filter((p) => isReady(p));
      if (!live.length && !ready.length) return;
      const catalog = await directory();
      const ids = new Set([
        ...live.map((q) => q.projectId),
        ...ready.map((p) => p.id),
      ]);
      for (const projectId of ids) {
        if (trying.has(projectId)) continue;
        await turn(projectId, async () => {
          const mine = () =>
            questions.open().filter((q) => q.projectId === projectId);
          for (const question of mine()) await follow(question, catalog);
          const project = ready.find((p) => p.id === projectId);
          if (project) ask(project, catalog);
          for (const question of mine())
            if (isOpen(question)) await advance(question, catalog);
            // The next check looks again when a tool or Git did not answer.
            else await clear(question, catalog).catch(() => {});
        });
      }
    },
    // Asks about the last days for a sentence that the owner writes. It starts no bot.
    async tryIt({ name, on, projectId, when, writes }: Try): Promise<Answer> {
      const busy = () =>
        trying.has(projectId) ||
        questions
          .open()
          .some((q) => q.projectId === projectId && q.trial && isOpen(q));
      const taken = refuse(
        409,
        "Another try works in this project. Wait for it.",
      );
      if (busy()) return taken;
      trying.add(projectId);
      try {
        return await turn(projectId, async () => {
          const events = ownBots.eventsSince(projectId, {
            ...{ most: trialEvents, since: Date.now() - ownTimes.trial },
          });
          const question = questionOf(
            projectId,
            [{ id: randomUUID(), name, when, on, writes }],
            ...([events, { trial: true }] as const),
          );
          if (!question) return ok({ note: nothing });
          const catalog = await directory();
          const project = findLinked(projects, catalog, projectId);
          if ("status" in project) return project;
          const chief = chiefIn(project.sourceId);
          if (!chief) return refuse(409, noChief);
          ownBots.ask(question);
          try {
            const answer = await start(question, project, catalog, chief);
            if ("note" in answer) throw Error("Only one without a click waits");
            return answer.status === 200 ? ok({ id: question.id }) : answer;
          } finally {
            if (!projects.assignment(question.id))
              questions.remove(question.id);
          }
        });
      } finally {
        trying.delete(projectId);
      }
    },
    // What the owner reads about a trial.
    trialOf(id: string): OwnTrial | undefined {
      const question = questions.get(id);
      if (!question?.trial) return;
      const { answer, events, state } = question;
      return {
        ...{ id, state, answer },
        events: ownBots
          .events(events)
          .map(({ at, id, kind, pull, task, title }) => ({
            ...{ id, at, kind, task, pull, title },
          })),
      };
    },
    shown(visible: DuckyProject[]): ShownOwnBots {
      const isShown = (id: string) => visible.some((p) => p.id === id);
      return {
        asks: ownBots.asks(),
        paused: ownBots.paused(),
        waiting: starts
          .open()
          .filter((s) => s.state.kind !== "working" && isShown(s.projectId))
          .map(({ botId, createdAt, id, on, projectId, state, why }) => ({
            ...{ id, projectId, botId, on, why, state, createdAt },
          })),
        failed: failedIn(visible),
      };
    },
  };
}

export type OwnQuestions = ReturnType<typeof createOwnQuestion>;
