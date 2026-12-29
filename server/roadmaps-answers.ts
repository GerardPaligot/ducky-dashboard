import { noPlans } from "../shared/chat.ts";
import { hasList } from "../shared/tasks.ts";
import { randomUUID } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import { firstOf } from "../shared/launch.ts";
import { needsOwner, stepUses, withoutStep } from "../shared/roadmaps.ts";
import { kindOf } from "../shared/schema/kinds.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import {
  type Proposal,
  type ProposedStep,
  type Roadmap,
  type RoadmapRequest,
} from "../shared/schema/roadmaps.ts";
import { decisionOn } from "./decisions.ts";
import { type DesignEngine } from "./designs.ts";
import { findLinked, seenBy } from "./linked.ts";
import { uncheckedTools } from "./messages.ts";
import { type Directory } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { type Following } from "./roadmaps-follow.ts";
import { type Preparing, Unread } from "./roadmaps-prepare.ts";
import {
  misshaped,
  notEarlyIn,
  type Problem,
  wantedOf,
  withNewIds,
} from "./roadmaps-shape.ts";
import { errorIn, ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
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
  const { bots, designs, projects, roadmaps, workflows } = stores;
  const { checkedAt, fixedIn, prepare, renew, revisedBy, versionOf } =
    preparing;
  const { catchUp } = following;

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
    { steps, message }: Proposal,
  ) =>
    inTurn(projectId, async (): Promise<Answer> => {
      const catalog = await directory();
      const project = findLinked(projects, catalog, projectId);
      if ("status" in project) return project;
      if (!hasList(project)) return refuse(409, noPlans);
      const { approved } = roadmaps.of(projectId);
      const running = approved?.state.kind === "running" ? approved : undefined;
      const team = botsOf(bots.list(), project.sourceId);
      const problems = [
        ...misshaped(
          ...([steps, fixedIn(running), team] as const),
          notEarlyIn(project, stores),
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
      const empty: Roadmap = {
        ...{ id: randomUUID(), projectId, version: "", steps: [] },
        createdAt: new Date().toISOString(),
        state: { kind: "proposed", revises: running?.id },
      };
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
        roadmaps.propose(value);
        checkedAt.set(value.id, Date.now());
      } catch (error) {
        return failed(error);
      }
      return ok({
        ok: true,
        note: "The owner can now read this plan on the page of the project. Nothing starts before the owner approves it there.",
      });
    });

  const shownAs = (id: string, version: string) => {
    const value = roadmaps.get(id);
    return value?.state.kind === "proposed" && value.version === version
      ? value
      : undefined;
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
    const [problem] = misshaped(
      ...([wanted, fixedIn(revisedBy(value)), team] as const),
      project && notEarlyIn(project, stores),
    );
    if (problem) {
      const step = value.steps.find((s) => s.key === problem.step);
      return refuse(
        409,
        step ? `“${step.title}”: ${problem.problem}` : problem.problem,
      );
    }
    const next = await prepare(value, await directory(), {
      steps: wanted,
      message: message ? value.message : undefined,
    });
    if (!shownAs(id, version)) return refuse(409, changed);
    roadmaps.save(next);
    return ok();
  }

  async function approve(id: string, version: string): Promise<Answer> {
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
    if (next.version !== version) return refuse(409, changed);
    const broken = next.steps.find((s) => s.problem);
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
    const { approved } = roadmaps.of(next.projectId);
    if (approved?.state.kind === "running" && !revised)
      return refuse(409, "Another plan of this project runs. Stop it first.");
    const at = new Date().toISOString();
    roadmaps.approve({
      ...next,
      state: { kind: "running", at },
      steps: [
        ...staying,
        ...next.steps.map((s) => ({ ...s, changes: [], since: at })),
      ],
      movedAt: revised?.movedAt,
      // Before it is sent, so that a crash never sends it twice.
      message: next.message
        ? { ...next.message, state: { kind: "unconfirmed" } }
        : revised?.message,
    });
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
    const find = () => {
      const value = roadmaps.get(id);
      const step = value?.steps.find((s) => s.launch.requestId === launchId);
      return value?.state.kind === "running" && step && needsOwner(step.state)
        ? step
        : undefined;
    };
    const step = find();
    if (!step) return refuse(409, stepChanged);
    if (type === "leave") {
      roadmaps.changeStep(id, launchId, { state: { kind: "left" } });
      return ok();
    }
    const again = {
      ...{ state: { kind: "waiting" as const }, again: true as const },
      since: new Date().toISOString(),
    };
    const first = projects.assignment(firstOf(step.launch).requestId);
    const design = projects.assignment(launchId)
      ? undefined
      : designs.ofWork(launchId);
    if (design && !decisionOn(design, projects))
      return refuse(
        409,
        "The design of this step has no approval yet. Decide about it first, or stop it.",
      );
    // Nothing started, so there is nothing to start twice.
    if (step.state.kind === "stopped" && !first) {
      roadmaps.changeStep(id, launchId, again);
      return ok();
    }
    const catalog = await directory();
    const linked = projects
      .list()
      .find((p) => p.id === roadmaps.get(id)?.projectId);
    const { errors, reasons } = linked ? seenBy(linked, catalog) : catalog;
    if (errors.length)
      return refuse(502, uncheckedTools({ ...catalog, errors, reasons }));
    const launched = [launchId, first?.requestId];
    const agentIds = launched.map(
      (id) => id && projects.assignment(id)?.agentId,
    );
    if (
      catalog.agents.some(
        (a) =>
          (agentIds.includes(a.id) ||
            (a.launchId && launched.includes(a.launchId))) &&
          ["running", "waiting"].includes(a.status),
      )
    )
      return refuse(409, "Its agent still works. Stop it first, or wait.");
    const value = roadmaps.get(id)!;
    const late = await catchUp(value, step, catalog);
    if (!late)
      return refuse(
        502,
        "Ducky could not check what became of this step. Try again in a minute.",
      );
    if (!find()) return refuse(409, stepChanged);
    // Its work can have gone on since the last check.
    if (!needsOwner(late.state)) {
      roadmaps.changeStep(id, launchId, late);
      return refuse(409, stepChanged);
    }
    const launch = withNewIds(step.launch);
    roadmaps.changeStep(id, launchId, {
      ...{ ...again, launch, finished: undefined, pull: undefined },
    });
    // What started from its code waits for the new one, or it would wait forever.
    workflows.moveEarly(launchId, launch.requestId);
    designs.moveEarly(launchId, launch.requestId);
    return ok();
  }
  return { approve, edit, failed, inTurn, propose, send, shownAs, solve };
}
