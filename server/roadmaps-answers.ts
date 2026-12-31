import { noPlans } from "../shared/chat.ts";
import { hasList } from "../shared/tasks.ts";
import { randomUUID } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import {
  nameOf,
  needsOwner,
  sameName,
  stepUses,
  topicOf,
  withoutStep,
} from "../shared/roadmaps.ts";
import { kindOf } from "../shared/schema/kinds.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import {
  type Proposal,
  type ProposedStep,
  type Roadmap,
  type RoadmapRequest,
} from "../shared/schema/roadmaps.ts";
import { type DesignEngine } from "./designs.ts";
import { findLinked } from "./linked.ts";
import { type Directory } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { type Following } from "./roadmaps-follow.ts";
import { type Preparing, Unread } from "./roadmaps-prepare.ts";
import {
  misshaped,
  notEarlyIn,
  type Problem,
  wantedOf,
} from "./roadmaps-shape.ts";
import { targetOf } from "./roadmaps-target.ts";
import { errorIn, ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { createSolving } from "./walks-solve.ts";
import { alone } from "./worktrees.ts";

export const changed =
  "The plan changed since this page showed it. Read it again, then decide.";

const stepChanged = "This step changed. Check it again.";

// What the owner and the lead of a project ask of a plan.
export function createAnswers(
  stores: Stores,
  directory: Directory,
  start: DesignEngine["start"],
  preparing: Preparing,
  following: Following,
) {
  const { bots, projects, roadmaps } = stores;
  const { checkedAt, fixedIn, prepare, renew, revisedBy, versionOf } =
    preparing;
  const { conflictsOf, loseWaits, othersOf, tryAgain, waitersOf, withoutLost } =
    preparing.between;
  const { catchUp, follow } = following;
  const solving = createSolving(stores, directory);

  const inTurn = <T>(projectId: string, work: () => Promise<T>) =>
    alone("roadmap " + projectId, work);

  const failed = (error: unknown): Answer => {
    if (error instanceof Unread)
      return refuse(
        502,
        `${error.message || "Ducky could not check the plan."} Try again in a minute.`,
      );
    throw error;
  };

  // Everything wrong with it, so that the lead can solve it at once.
  const refusal = (problems: Problem[]): Answer => ({
    status: 409,
    body: {
      error:
        "This plan cannot work. The owner does not see it. Send another one.",
      problems,
    },
  });

  const propose = (
    { chatId, projectId }: { chatId: string; projectId: string },
    { steps, message, ...about }: Proposal,
  ) =>
    inTurn(projectId, async (): Promise<Answer> => {
      const catalog = await directory();
      const project = findLinked(projects, catalog, projectId);
      if ("status" in project) return project;
      if (!hasList(project)) return refuse(409, noPlans);
      const target = targetOf(about, roadmaps.of(projectId));
      if ("refusal" in target) return target.refusal;
      const { replaces, revises, ...named } = target;
      const empty: Roadmap = {
        ...{ id: randomUUID(), projectId, version: "", steps: [] },
        createdAt: new Date().toISOString(),
        state: { kind: "proposed", revises },
        ...named,
      };
      const team = botsOf(bots.list(), project.sourceId);
      const problems = [
        ...conflictsOf({ ...empty, steps }),
        ...misshaped(
          ...([steps, fixedIn(revisedBy(empty)), team] as const),
          ...([notEarlyIn(project, stores), othersOf(empty)] as const),
        ),
        ...steps.flatMap(({ key, botId, use }): Problem[] => {
          const bot = team.find((b) => b.id === botId);
          return !bot
            ? [{ step: key, problem: "This teammate is not in the project." }]
            : !stepUses(bot.kind).length
              ? [
                  {
                    step: key,
                    problem: `“${kindOf(bot.kind).name}” cannot be planned from a task.`,
                  },
                ]
              : use && !stepUses(bot.kind).includes(use)
                ? [
                    {
                      step: key,
                      problem: `“${profileOf(use).use}” is not one of the uses of ${bot.name}.`,
                    },
                  ]
                : [];
        }),
      ];
      if (problems.length) return refusal(problems);
      try {
        const value = await prepare(empty, catalog, { steps, message });
        const found = [
          ...value.steps.flatMap(({ key, problem }): Problem[] =>
            problem ? [{ step: key, problem }] : [],
          ),
          ...(value.message?.problem
            ? [{ problem: `The message: ${value.message.problem}` }]
            : []),
        ];
        if (found.length) return refusal(found);
        if (value.steps.length < steps.length) return refuse(409, changed);
        // The conversation can end while Ducky checks its plan.
        if (!stores.chats.list().some((c) => c.id === chatId))
          return refuse(401, "This conversation is over.");
        roadmaps.propose(value, replaces);
        checkedAt.set(value.id, Date.now());
      } catch (error) {
        return failed(error);
      }
      return ok({
        ok: true,
        note: `This is ${revises ? "a new version of the plan" : "a new plan,"} “${nameOf(empty)}”. The owner can now read it on the page of the project. Nothing starts before the owner approves it there.`,
      });
    });

  const shownAs = (id: string, version: string) => {
    const value = roadmaps.get(id);
    return value?.state.kind === "proposed" && value.version === version
      ? value
      : undefined;
  };

  // A problem as the owner reads it, with the title of its step.
  const saidOf = ({ steps }: Roadmap, { problem, step: key }: Problem) => {
    const step = steps.find((s) => s.key === key);
    return step ? `“${step.title}”: ${problem}` : problem;
  };

  async function edit(
    request: Extract<RoadmapRequest, { type: "edit" }>,
  ): Promise<Answer> {
    const { id, version, steps, message } = request;
    const value = shownAs(id, version);
    if (!value) return refuse(409, changed);
    const wanted = steps.flatMap((step): ProposedStep[] => {
      const known = value.steps.find((s) => s.key === step.key);
      return known
        ? // The page always says it, so an absent one asks for the design.
          [
            {
              ...{ ...wantedOf(known, step.botId), ...step },
              without: step.without,
              // A page from before an update does not know them, so they stay.
              afterPlans: step.afterPlans ?? known.afterPlans,
            },
          ]
        : [];
    });
    if (wanted.length < steps.length) return refuse(409, changed);
    const team = bots.list();
    // A page from before an update can ask for what this teammate does not do.
    const lacks = steps.find(({ key, botId, use }) => {
      const bot = team.find((b) => b.id === botId);
      const known = value.steps.find((s) => s.key === key)!;
      return (
        use &&
        bot &&
        !stepUses(bot.kind).includes(use) &&
        !(known.botId === botId && known.launch.profile === use)
      );
    });
    if (lacks) return refuse(409, changed);
    const project = projects.list().find((p) => p.id === value.projectId);
    const [problem] = [
      ...conflictsOf({ ...value, steps: wanted }),
      ...misshaped(
        ...([wanted, fixedIn(revisedBy(value)), team] as const),
        project && notEarlyIn(project, stores),
        othersOf(value),
      ),
    ];
    if (problem) return refuse(409, saidOf(value, problem));
    const next = await prepare(value, await directory(), {
      steps: wanted,
      message: message ? value.message : undefined,
    });
    if (!shownAs(id, version)) return refuse(409, changed);
    roadmaps.save(next);
    return ok();
  }

  async function approve(id: string, version: string): Promise<Answer> {
    const known = roadmaps.get(id);
    // Before the version, so that the owner reads the reason.
    const conflict = (now?: Roadmap) => {
      const [found] = now ? conflictsOf(now) : [];
      return now && found && refuse(409, saidOf(now, found));
    };
    const early =
      known?.state.kind === "proposed" ? conflict(known) : undefined;
    if (early) return early;
    const value = shownAs(id, version);
    if (!value) {
      // The answer to the first click may have been lost.
      const same = roadmaps.get(id);
      return same?.state.kind === "running" && same.version === version
        ? ok()
        : refuse(409, changed);
    }
    const wasRunning = revisedBy(value)?.state.kind === "running";
    const next = await renew(value, await directory());
    const broken = next.steps.find((s) => s.problem);
    const isNew =
      broken?.problem !==
      value.steps.find((s) => s.key === broken?.key)?.problem;
    if (next.version !== version && !isNew) return refuse(409, changed);
    if (broken) return refuse(409, `“${broken.title}”: ${broken.problem}`);
    if (next.message?.problem)
      return refuse(409, `The message: ${next.message.problem}`);
    // Nothing below waits, so what starts meanwhile cannot start again.
    if (!shownAs(id, version)) return refuse(409, changed);
    const revised = revisedBy(next);
    if (wasRunning && revised?.state.kind === "stopped")
      return refuse(
        409,
        "The plan that this one changes was stopped meanwhile. Approve again to go on with this one.",
      );
    const kept = fixedIn(revised);
    if (versionOf(next, kept) !== version) return refuse(409, changed);
    const all = [...kept, ...next.steps];
    // What stays can wait for a step that this version drops.
    const dropped = (revised?.steps ?? []).filter(
      (s) => !all.some((o) => o.key === s.key),
    );
    const staying = dropped.reduce(
      (rest, { key }) => withoutStep(rest, key),
      [...kept, ...dropped],
    );
    // Another plan can have been approved meanwhile.
    const late = conflict(next);
    if (late) return late;
    const { revised: runs } = othersOf(next);
    if (runs && runs.id !== revised?.id) return refuse(409, changed);
    const at = new Date().toISOString();
    roadmaps.approve(
      {
        ...next,
        state: { kind: "running", at },
        // The owner can have changed the name since the proposal.
        ...(revised && { name: revised.name, topic: topicOf(revised) }),
        steps: [
          ...staying,
          ...next.steps.map((s) => ({
            ...{ ...s, changes: [], since: at, changedBy: undefined },
          })),
        ],
        filesUnread: undefined,
        movedAt: revised?.movedAt,
        // Before it is sent, so that a crash never sends it twice.
        message: next.message
          ? { ...next.message, state: { kind: "unconfirmed" } }
          : revised?.message,
      },
      revised?.id,
    );
    loseWaits(next.projectId, revised);
    checkedAt.delete(id);
    return ok();
  }

  async function send(id: string) {
    const message = roadmaps.get(id)?.message;
    if (!message) return;
    // A new version can take over the message meanwhile.
    const holder = () =>
      roadmaps
        .list()
        .find((r) => r.message?.launch.requestId === message.launch.requestId);
    let reason = "Ducky could not send it.";
    try {
      const answer = await start(message.launch, await directory(), {
        askedAt: new Date().toISOString(),
        gate: () =>
          holder()?.state.kind === "running"
            ? undefined
            : "The plan was stopped before Ducky could send it.",
      });
      reason = errorIn(answer) ?? reason;
    } catch (error) {
      if (error instanceof Refusal) reason = error.message;
    }
    const record = projects.assignment(message.launch.requestId);
    const now = holder();
    if (!now?.message) return;
    roadmaps.save({
      ...now,
      message: {
        ...now.message,
        state: !record
          ? { kind: "failed", reason }
          : { kind: record.status === "started" ? "sent" : "unconfirmed" },
      },
    });
  }

  // The owner looked at a step that needs them.
  async function solve(
    type: "retry" | "leave",
    id: string,
    launchId: string,
  ): Promise<Answer> {
    const answer = await solving(type, launchId, {
      changed: stepChanged,
      projectId: () => roadmaps.get(id)?.projectId,
      find() {
        const value = roadmaps.get(id);
        const step = value?.steps.find((s) => s.launch.requestId === launchId);
        return value?.state.kind === "running" && step && needsOwner(step.state)
          ? step
          : undefined;
      },
      changeStep(change) {
        const value = roadmaps.get(id);
        const step = value?.steps.find((s) => s.launch.requestId === launchId);
        const kind = change.state?.kind;
        roadmaps.changeStep(id, launchId, {
          // What waited for this step must not get its lost waits.
          ...(value && kind === "left" && withoutLost(value, launchId)),
          ...(value && step && kind === "waiting" && tryAgain(value, step)),
          ...change,
        });
      },
      catchUp(step, catalog) {
        const value = roadmaps.get(id)!;
        return catchUp(value, step, catalog, () =>
          follow(value, step, catalog, { waiters: waitersOf(value) }),
        );
      },
    });
    const value = roadmaps.get(id);
    if (value) loseWaits(value.projectId);
    return answer;
  }

  // The step goes on without what it can no longer get from another plan.
  function goOnWithout(id: string, launchId: string): Answer {
    const value = roadmaps.get(id);
    const step = value?.steps.find((s) => s.launch.requestId === launchId);
    if (
      value?.state.kind !== "running" ||
      step?.state.kind !== "stopped" ||
      !step.state.lost
    )
      return refuse(409, stepChanged);
    roadmaps.changeStep(id, launchId, {
      ...withoutLost(value, launchId),
      state: { kind: "waiting" },
      since: new Date().toISOString(),
    });
    return ok();
  }

  function rename(id: string, name: string): Answer {
    const value = roadmaps.get(id);
    const isOpen = ({ state }: Roadmap) =>
      state.kind === "running" || state.kind === "proposed";
    if (!value || !isOpen(value)) return refuse(409, changed);
    const { answers, approved } = roadmaps.of(value.projectId);
    const same = [...approved, ...answers].find(
      (r) =>
        isOpen(r) && topicOf(r) !== topicOf(value) && sameName(nameOf(r), name),
    );
    if (same)
      return refuse(
        409,
        `Another plan has the name “${nameOf(same)}”. Choose another one.`,
      );
    roadmaps.rename(id, name);
    return ok();
  }

  return {
    ...{ approve, edit, failed, goOnWithout, inTurn, propose, rename },
    ...{ send, shownAs, solve },
  };
}
