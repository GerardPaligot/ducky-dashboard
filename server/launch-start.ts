import { compassNames, readsCompass } from "../shared/launch-compass.ts";
import { fillApproved, reviewsArchitecture } from "../shared/architecture.ts";
import { isFixing } from "../shared/conflicts.ts";
import { fillEarly, fillReading } from "../shared/early.ts";
import { fillFile, fillOpinion } from "../shared/designs.ts";
import {
  fillWorktree,
  launchBranch,
  launchName,
  worktreeReasons,
} from "../shared/launch.ts";
import { beginsWork, evaluatesIdea } from "../shared/evaluations.ts";
import { markerOf } from "../shared/marker.ts";
import { partsAsked } from "../shared/parts.ts";
import { linksTask } from "../shared/links.ts";
import { agentName } from "../shared/names.ts";
import { keptIn } from "../shared/reviewer-choice.ts";
import { rulesOf } from "../shared/rules.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { canPost } from "../shared/schema/profiles.ts";
import { hasCode, taskLabel } from "../shared/tasks.ts";
import { screenshotFolder } from "../shared/screenshots.ts";
import { reviewsInterface, testsProduct } from "../shared/testing.ts";
import { giveDesign } from "./approved.ts";
import { giveKinds } from "./finding-kinds.ts";
import { createRechecks } from "./launch-again.ts";
import {
  askingAgents,
  expectName,
  nameAgent,
  readyAgents,
  readyTalks,
} from "./launch-agents.ts";
import { error, type Launching, ok } from "./launch-planning.ts";
import { type CheckedPrompt } from "./launch-prompt.ts";
import { type Subject } from "./launch-subject.ts";
import { hashOf } from "./leads.ts";
import { notInDucky, toolErrors, uncheckedTools } from "./messages.ts";
import {
  NotConfirmed,
  type About,
  type GuardedTool,
} from "./orchestrators/guarded.ts";
import {
  cleanCheckout,
  defaultBranch,
  noDefaultBranch,
  type Catalog,
  type SourceRef,
} from "./orchestrators/index.ts";
import { OpenedTerminal } from "./orchestrators/tools.ts";
import { type Spot } from "./reading.ts";
import { NotStarted } from "./refusal.ts";
import { whyRepaired } from "./repairs.ts";
import { silent } from "./slots.ts";
import { preparesSplit } from "../shared/splitting.ts";
import { hideFolder } from "./specs.ts";
import { explained } from "./tools.ts";
import { whileStarting } from "./unclear.ts";
import { alone } from "./worktrees.ts";

// Tells whether the instructions of a bot changed, and nothing about them.
const instructionsOf = ({ bot }: Pick<ApprovedLaunch, "bot">) =>
  bot && hashOf(bot.instructions.trim()).slice(0, 12);

// The worktree of the pull request cannot be shared now.
class NotShared extends NotStarted {
  readonly reason: string;
  constructor(reason: string) {
    super("Nothing was started. " + reason);
    this.reason = reason;
  }
}

// Starts the agent, or sends the message to the one that exists.
export async function startAgent(
  launching: Launching,
  { broken, data, pr, taskDigest, title }: Subject,
  checked: CheckedPrompt,
  rechecks: ReturnType<typeof createRechecks>,
  chosen: { orchestrator: GuardedTool; ref: SourceRef; account?: string },
) {
  const {
    services,
    projects,
    bots,
    workflows,
    designs,
    request,
    planning,
    job,
    project,
    catalog,
    directory,
    source,
    digest,
    replay,
  } = launching;
  const {
    requestId,
    projectId,
    taskId,
    prNumber,
    revision,
    profile,
    comments,
    prompt,
    repair,
    lessons,
    cleanup,
    existingAgentId,
    worktreeId,
  } = request;
  const {
    replies,
    tells,
    ends,
    applied,
    fixesHere,
    findings,
    conflicts,
    solving,
    stale,
  } = job;
  const { blocked, local } = planning;

  const { expected, here } = checked;
  const { checkAuthor, checkPull, findAgain, findPlace, others, share } =
    rechecks;
  const { orchestrator, ref } = chosen;
  let { account } = chosen;

  const shared =
    worktreeId ??
    catalog.agents.find((a) => a.id === existingAgentId)?.workspace.id;
  // `place` is the worktree to share, and `apart` why a reviewer gets a new one instead.
  const begin = async (
    place = worktreeId,
    apart?: string,
    listing?: Catalog,
    // Only for a look at the whole project.
    spot?: Spot,
  ) => {
    // A repeated request may have waited for the first one.
    const previous = replay();
    if (previous) return previous;
    if (conflicts) {
      const current = await directory();
      if (
        isFixing(pr!, {
          agents: current.agents,
          assignments: projects.allAssignments(),
          projects: projects.list(),
          errors: toolErrors(current),
        })
      )
        return error(stale, "An agent is already fixing this pull request.");
    }
    if (broken) {
      const repaired = await whyRepaired(
        ...([services, projects, workflows] as const),
        ...([await directory(), broken] as const),
      );
      if (repaired) return error(409, repaired + " Nothing was started.");
    }
    const current = await checkAuthor(listing);
    const compares = reviewsArchitecture(profile);
    // The approved design can name the one of the screens.
    const design =
      compares || reviewsInterface(profile)
        ? await giveDesign(
            services.git,
            { designs, projects },
            project,
            pr ?? { ...local!, isCrossRepository: false },
          )
        : undefined;
    const { file, opinion } = planning.design ?? {};
    // The owner saw the prompt with a design, so nothing else has the one without.
    const { early } = planning;
    const seen =
      request.design?.kind === "without"
        ? expected
        : share
          ? fillWorktree(prompt, place ? "shared" : "new")
          : prompt;
    const known = design
      ? fillApproved(seen, design.how)
      : file === undefined
        ? seen
        : fillOpinion(fillFile(seen, file), opinion ?? "");
    const complete = early
      ? fillEarly(known, early, project.repository, request.computer)
      : spot
        ? fillReading(
            known,
            { commit: spot.commit, shared: !!spot.room },
            project.repository,
            request.computer,
          )
        : known;
    // Not every step of a workflow has its task.
    const run = planning.workflow
      ? workflows.run(planning.workflow)
      : undefined;
    // A review from a pull request names no task, but the pull request can link one.
    const linked =
      !taskId && !run?.repair && !run?.lessons && pr
        ? data.tasks.find((t) => linksTask(pr, t))
        : undefined;
    // Every task that the agent reads, also those that only its pull request links.
    const [first, ...more] = new Set(
      [
        ...[taskId, run?.taskId, linked?.id],
        ...(pr
          ? [
              ...[pr.taskId, ...(pr.taskIds ?? [])],
              ...data.tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
            ]
          : []),
      ].filter((id) => id !== undefined),
    );
    const about: About = first
      ? { taskIds: [first, ...more] }
      : { none: "It has no task: " + profile };
    const reporting =
      (await planning.fill?.(complete)) ??
      (here && planning.fillReview!(requestId, complete, here.id)) ??
      (request.workflow && (repair || lessons)
        ? planning.fillReport?.(requestId, complete, profile, {
            repair,
            lessons,
            cleanup,
          })
        : undefined) ??
      complete;
    // Its agent opens the pull request.
    const filled =
      repair || lessons
        ? (planning.fillName?.(requestId, reporting) ?? reporting)
        : preparesSplit(profile)
          ? planning.fillSplit!(requestId, reporting)
          : reporting;
    // Beside the approved prompt, which has no room for them.
    const kinds = canPost(profile) || undefined;
    const parts = kinds ? partsAsked(prompt, run, requestId) : [];
    const ruled = kinds
      ? giveKinds(filled, request, { inDucky: !!(here ?? local), project, run })
      : filled;
    const ended = ends
      ? planning.fillEnd!(
          {
            ...{ id: requestId, projectId, taskId, title },
            digest: evaluatesIdea(profile) ? taskDigest : undefined,
          },
          ruled,
        )
      : ruled;
    // Not in the prompt that the owner approved, which stays valid when a file changes.
    const names = readsCompass(request)
      ? await services.compassNames?.(project)
      : undefined;
    const idea =
      taskId && taskDigest && beginsWork(request)
        ? services.ideaNote?.({ projectId, taskId }, taskDigest)
        : undefined;
    // For the builder of a task that was refined first, or for its designer.
    const refined = planning.split && services.splitNote?.(requestId);
    const input = {
      ...request,
      prompt: [
        applied?.fill?.(ended) ?? ended,
        ...(names ? [compassNames(names, request)] : []),
        ...(idea ? [idea] : []),
        ...(refined ? [refined] : []),
      ]
        .filter(Boolean)
        .join("\n"),
      account: account!,
      name: agentName({
        taskId: taskId ?? run?.taskId ?? linked?.id,
        repair: repair ?? run?.repair,
        lessons: lessons ?? run?.lessons,
        // The launch of the work knows it for each later step.
        cleanup: cleanup ?? (run && projects.assignment(run.id)?.cleanup),
        title: title || (run?.title ?? linked?.title),
        prNumber,
        // Also one that was deleted after a plan with it was approved.
        bot: bots.list().find((b) => b.id === request.bot?.id),
        profile,
      }),
      workspaceTitle:
        (taskId ? taskLabel(taskId) : prNumber ? "PR #" + prNumber : title) +
        " · " +
        launchName(profile),
    };
    const pass = () => {
      const refusal = planning.gate?.();
      if (refusal) throw new NotStarted(refusal);
    };
    let previousUpdate: string | undefined;
    let agentsBefore: string[] | undefined;
    let start: () => Promise<{
      agentId: string;
      workspaceId?: string;
      account?: string;
    }>;
    if (existingAgentId) {
      const readAgent = async () => {
        const current = await directory();
        const now = findAgain(current);
        if ("status" in now) return now;
        // A message to a conversation writes nothing in the checkout.
        if (
          tells ? silent(current, request.orchestrator) : current.errors.length
        )
          return error(
            planning.planned ? 502 : 409,
            uncheckedTools(current, ", where this checkout may be busy"),
          );
        const target = (
          tells
            ? await readyTalks(current, project.sourceId)
            : blocked?.reply
              ? await askingAgents(current, project.sourceId)
              : await readyAgents(
                  projects,
                  project,
                  current,
                  others(),
                  !!blocked,
                )
        ).find(
          (a) =>
            a.id === existingAgentId &&
            a.workspace?.id === shared &&
            a.orchestrator === request.orchestrator &&
            a.provider === request.provider,
        );
        // A blocked agent can have work that is not committed.
        if (
          replies &&
          !blocked!.reply &&
          target &&
          target.updatedAt !== blocked!.updatedAt
        )
          return error(
            stale,
            "This agent did something since. Nothing was sent.",
          );
        if (
          !target?.cwd ||
          (!blocked &&
            !tells &&
            !(await cleanCheckout(services.git, target.cwd)))
        )
          return error(
            stale,
            "Select an idle project agent with a clean checkout.",
          );
        return target;
      };
      const target = await readAgent();
      if ("status" in target && "body" in target) return target;
      // An agent at rest gets one message at most after each thing that it did. For an answer
      // inside a turn, its tool sees to that itself.
      previousUpdate = blocked?.reply ? undefined : target.updatedAt;
      account = target.account ?? projects.agentAccount(target.id);
      const ready = async () => {
        const now = await readAgent().catch(() => undefined);
        if (
          !now ||
          "body" in now ||
          (!blocked?.reply && now.updatedAt !== target.updatedAt)
        )
          throw new NotStarted(
            "This agent or its checkout changed while the message waited. Ducky sent nothing.",
            solving ||
              replies ||
              tells ||
              !!local ||
              !now ||
              ("body" in now && now.status === 502),
          );
        await checkAuthor();
        await checkPull();
        pass();
        record.findings = checked.sent;
        restartClock();
      };
      const sendIt = async () => {
        if (!blocked?.reply)
          return orchestrator.send(
            { ...target, account },
            input.prompt,
            ready,
            about,
          );
        await ready();
        await orchestrator.reply!(
          ...([target.id, blocked.reply.id, blocked.reply.answers] as const),
          about,
        );
        return { account };
      };
      start = async () => ({
        ...(await sendIt()),
        agentId: target.id,
        workspaceId: target.workspace?.id,
      });
    } else if (place) {
      const find = async (listing?: Catalog) => {
        // Not every tool calls `ready` before it starts the agent.
        if (spot?.room) return spot.room.find();
        const found = await findPlace(listing ?? (await directory()));
        if ("reason" in found) throw new NotShared(found.reason);
        if (found.id !== place)
          throw new NotShared("The branch is in another worktree now.");
        // Last, because not every tool calls `ready` before it starts the agent.
        const refusal = await planning.design?.refuse?.();
        if (refusal) throw new NotStarted(refusal);
        return found;
      };
      const { handle, agents } = await find(current);
      agentsBefore = agents;
      const ready = async () => {
        const current = await checkAuthor();
        record.agentsBefore = (await find(current)).agents;
        await checkPull();
        pass();
        restartClock();
      };
      start = async () => ({
        ...(await orchestrator.launchIn(handle, input, ready, about)),
        workspaceId: place,
      });
    } else {
      const base =
        spot?.commit ??
        early?.start ??
        (await defaultBranch(services.git, source.project.id));
      if (!base) return error(409, noDefaultBranch(hasCode(project)));
      start = () =>
        orchestrator.launch(
          ref,
          base,
          launchBranch(planning.design?.branchOf ?? requestId),
          input,
          async () => {
            await checkAuthor();
            await checkPull();
            pass();
            restartClock();
          },
          about,
        );
    }
    // Its images must not look like work to keep. Without this rule, the test still works.
    if (testsProduct(profile))
      await hideFolder(services, project.root, screenshotFolder).catch(
        () => {},
      );
    await checkPull();
    if (!projects.enabled().has(project.sourceId))
      return error(404, notInDucky);
    pass();
    const record: Assignment = {
      requestId,
      projectId,
      computer: request.computer,
      taskId,
      botId: request.bot?.id,
      profile,
      orchestrator: request.orchestrator,
      provider: request.provider,
      model: request.model,
      reasoning: request.reasoning,
      prNumber,
      revision,
      repair,
      lessons,
      cleanup,
      existingAgentId,
      worktreeId: place,
      apart,
      branchOf: planning.design?.branchOf,
      previousUpdate,
      agentsBefore,
      createdAt: new Date().toISOString(),
      askedAt: planning.askedAt,
      status: "uncertain",
      planned: planning.workflow ? undefined : planning.planned,
      plannedAt: planning.workflow ? undefined : planning.plannedAt,
      workflow: planning.workflow,
      asks: planning.asks,
      baseRevision: planning.baseRevision,
      // Only this review says on the page that it compared the change with it.
      approved: compares ? design?.approved : undefined,
      findings: checked.sent,
      account,
      instructions: instructionsOf(request),
      readyAt: planning.readyAt ?? planning.askedAt,
      marked: comments && prompt.includes(markerOf(requestId)),
      kinds,
      parts: parts.length ? parts : undefined,
    };
    // The wait does not count in the time that a tool has to list the agent.
    const restartClock = () => {
      record.createdAt = new Date().toISOString();
      projects.confirm(record);
    };
    if (!projects.reserve(record, digest))
      return replay() ?? error(409, "Refresh the launch history.");
    if (!existingAgentId)
      expectName(orchestrator, projects, requestId, input.name);
    const reopen = applied?.keep();
    const chooses =
      planning.chooses ?? workflows.placeOf(project.sourceId).chooses ?? "all";
    const { always = [], byHand = [] } = planning;
    const forget = request.workflow
      ? workflows.add({
          ...{ id: requestId, projectId, taskId, repair, lessons, title },
          cleanup,
          botId: request.bot?.id,
          createdAt: record.createdAt,
          next: request.workflow,
          talks: request.workflow.final && true,
          undesigned: request.undesigned,
          rules: rulesOf(
            request.workflow.review ?? [],
            planning.rules ?? workflows.rules(),
            project.sourceId,
            always,
          ),
          early,
          corrects:
            planning.corrects ??
            workflows.placeOf(project.sourceId).corrects ??
            "all",
          chooses,
          kept:
            chooses === "lead"
              ? keptIn(request.workflow.review ?? [], [...always, ...byHand])
              : undefined,
          state: { kind: "waiting", step: "code" },
        })
      : planning.design?.keep?.();
    try {
      const { account: used, ...launched } = await whileStarting(
        requestId,
        start,
      );
      const confirmed: Assignment = {
        ...record,
        ...launched,
        status: "started",
      };
      projects.confirm(confirmed);
      projects.rememberAccount(launched.agentId, used);
      const { agentId } = launched;
      if (!existingAgentId)
        await nameAgent(orchestrator, projects, {
          ...{ requestId, agentId, name: input.name },
        });
      return ok(confirmed, used !== account || undefined);
    } catch (problem) {
      services.tools?.learnFrom(request, problem);
      if (problem instanceof OpenedTerminal) {
        const { workspaceId = place } = problem;
        const opened = { ...record, workspaceId, terminal: true as const };
        projects.confirm(opened);
        return ok(opened);
      }
      if (problem instanceof NotStarted) {
        projects.release(requestId);
        forget?.();
        reopen?.();
        throw problem;
      }
      return ok(record);
    }
  };
  const review = async () => {
    const current = await directory();
    const found = await findPlace(current);
    // Its branch can be in no second worktree.
    const elsewhere = (reason: string, listing?: Catalog) => {
      if (!fixesHere) return begin(undefined, reason, listing);
      throw new NotStarted(
        `Nothing was started. ${reason}`,
        !!current.errors.length ||
          [worktreeReasons.occupied, worktreeReasons.unreadable].includes(
            reason,
          ),
      );
    };
    if ("reason" in found) return elsewhere(found.reason, current);
    return alone(found.id, () => begin(found.id)).catch((problem) => {
      if (problem instanceof NotShared) return elsewhere(problem.reason);
      throw problem;
    });
  };
  const { reading } = planning;
  const turn = () =>
    reading
      ? reading(
          { requestId, root: project.root, tool: orchestrator, ref },
          (spot) => begin(spot.room?.id, undefined, undefined, spot),
        )
      : share
        ? review()
        : shared
          ? alone(shared, () => begin())
          : begin();
  // Two projects can share a repository, so the pull request has its own turn.
  return (
    solving || conflicts || findings
      ? alone(`${project.repository.toLowerCase()}#${prNumber}`, turn)
      : repair
        ? alone("repair " + project.repository.toLowerCase(), turn)
        : turn()
  ).catch((problem) => {
    if (!(problem instanceof NotStarted)) throw problem;
    const { body, status } = error(
      planning.planned && problem.temporary ? 502 : 409,
      explained(services.tools, request, problem).message,
    );
    // The page opens the text of this task.
    const confirm =
      problem instanceof NotConfirmed ? problem.taskId : undefined;
    return { status, body: { ...body, ...(confirm && { confirm }) } };
  });
}
