import { createHash } from "node:crypto";
import { botProblem } from "../shared/bots.ts";
import { isFixing } from "../shared/conflicts.ts";
import {
  accountFor,
  authorReasons,
  canFixFeedback,
  comparable,
  competitors,
  eligibleAgents,
  lacksInstructions,
  launchBranch,
  launchName,
  launchPrompt,
  reviews,
  unreadCommenter,
} from "../shared/launch.ts";
import { linksTask } from "../shared/links.ts";
import { type AccountChoices } from "../shared/schema/accounts.ts";
import { type AuthorOffer } from "../shared/schema/conflicts.ts";
import { approvedLaunch, type Assignment } from "../shared/schema/launch.ts";
import { profiles } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { taskContext } from "../shared/schema/tasks.ts";
import { orchestratorNames, providerNames } from "../shared/schema/tools.ts";
import { taskErrors, taskLabel } from "../shared/tasks.ts";
import { expandHome } from "./config.ts";
import { findLinked } from "./linked.ts";
import {
  changed,
  checkFindings,
  newCommit,
  sendProblem,
  toSend,
} from "./findings.ts";
import {
  toolErrors,
  toolNames,
  uncheckedTools,
  unknownProject,
} from "./messages.ts";
import {
  NotStarted,
  cleanCheckout,
  defaultBranch,
  describeAgents,
  git,
  sourceRef,
  uncommitted,
  type Catalog,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { notOnOrigin, ownerOf } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { type Projects, type Services } from "./services.ts";
import { explain } from "./sources/problems.ts";
import { type Bots } from "./storage/bots.ts";
import { alone, busy, findWorktree } from "./worktrees.ts";

const trackerServices = { asana: "Asana", github: "GitHub" } as const;

export async function context(
  services: Services,
  project: DuckyProject,
  taskId: string,
  selected: number | "all" | null = "all",
) {
  const data = await services.readProjectSources(
    project.tasks,
    project.repository,
  );
  const unread = data.errors[taskErrors[project.tasks.tracker]];
  const missing = { status: 404, error: "Task unavailable in this project." };
  if (!data.tasks.some((t) => t.id === taskId && !t.linkedOnly))
    return unread ? { status: 502, error: unread } : missing;
  const tracker = project.tasks.tracker;
  const task = await services
    .readTaskDetail(taskId, project.repository)
    .catch((error: unknown) => {
      throw error instanceof Refusal
        ? error
        : new Refusal(
            502,
            "Ducky could not read this task. " +
              explain(trackerServices[tracker], error),
          );
    });
  if (task.id !== taskId) return missing;
  const linked = selected
    ? await services.readTaskPRs(
        task,
        project.repository,
        data.prs,
        selected === "all" ? undefined : selected,
      )
    : { prs: [], problem: undefined };
  return {
    data,
    detail: taskContext.parse({ task, ...linked }),
    problem: linked.problem,
  };
}

const unreadPull = (problem = "") =>
  `Ducky could not read the pull request on GitHub. ${problem}`.trim();

type Failure = { status: number; body: { error: string } };

export async function readAccounts(
  orchestrator: Orchestrator,
  provider: GlobalRequest["provider"],
): Promise<AccountChoices["accounts"] | Failure> {
  const accounts = await orchestrator.accounts(provider).catch(() => null);
  return (
    accounts ?? {
      status: 502,
      body: {
        error: `Ducky could not read the ${providerNames[provider]} accounts in ${orchestratorNames[orchestrator.id]}. Check that it is running.`,
      },
    }
  );
}

export async function chooseAccount(
  orchestrator: Orchestrator,
  projects: Projects,
  sourceId: string,
  request: Pick<GlobalRequest, "orchestrator" | "provider" | "account">,
  // A planned start tries again when the tool could not check the account.
  planned = false,
): Promise<string | Failure> {
  const accounts = await readAccounts(orchestrator, request.provider);
  if (!Array.isArray(accounts)) return accounts;
  const wanted = accounts.find((a) => a.id === request.account);
  if (planned && wanted?.unread)
    return {
      status: 502,
      body: {
        error: `${orchestratorNames[orchestrator.id]} could not check this ${providerNames[request.provider]} account. Try again.`,
      },
    };
  const preferred = projects.preferredAccount(sourceId, request);
  return (
    accountFor({ accounts, preferred }, request.account)?.id ?? {
      status: 409,
      body: {
        error: `Choose a ${providerNames[request.provider]} account that is signed in.`,
      },
    }
  );
}

export async function validateModel(
  orchestrator: Orchestrator,
  { provider, model, reasoning }: GlobalRequest,
  account?: string,
) {
  if (!model && !reasoning) return;
  const choices = await orchestrator
    .models(provider, account)
    .catch(() => null);
  if (!choices)
    return {
      status: 502,
      body: {
        error: `Could not check the model in ${orchestratorNames[orchestrator.id]}. Refresh the model list.`,
      },
    };
  const selected = choices.find((m) => m.id === model);
  if (
    !selected ||
    (reasoning && !selected.thinkingOptionIds.includes(reasoning))
  )
    return {
      status: 400,
      body: {
        error:
          "This model or reasoning level is not available. Choose another one.",
      },
    };
}

// The agents of a project that can receive a message now.
const readyAgents = async (
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  assignments: Assignment[],
) =>
  eligibleAgents(
    {
      ...{ tasks: [], prs: [], issues: [], errors: {} },
      projects: [project],
      assignments,
      publications: projects.publications(),
      agents: await describeAgents(catalog, project.sourceId),
    },
    project.id,
  );

// Finds the agent that wrote a pull request, if it can work on it now. The page only
// shows it. The launch checks the agent again.
export async function findAuthor(
  services: Pick<Services, "readBranch">,
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  { branch }: PR,
  // For a message that is about to be sent. It must not block itself.
  sending?: string,
): Promise<AuthorOffer> {
  if (catalog.errors.length) return { reason: uncheckedTools(catalog) };
  const agents = await describeAgents(catalog, project.sourceId);
  const assignments = projects
    .allAssignments()
    .filter((a) => a.requestId !== sending);
  const first = assignments.find(
    (a) => !a.existingAgentId && launchBranch(a.requestId) === branch,
  );
  const guests = new Set(
    assignments.filter((a) => a.worktreeId).map((a) => a.agentId),
  );
  const author =
    agents.find((a) => a.id === first?.agentId) ??
    ownerOf(
      agents.filter((a) => a.branch === branch && !guests.has(a.id)),
      assignments,
    );
  if (!author?.workspace) return { reason: authorReasons.unknown };
  if (["running", "waiting"].includes(author.status))
    return { reason: authorReasons.working };
  if (busy(catalog, author.workspace.id, assignments, projects.publications()))
    return { reason: authorReasons.occupied };
  const ready = await readyAgents(projects, project, catalog, assignments);
  if (!author.cwd || !ready.some((a) => a.id === author.id))
    return { reason: authorReasons.unavailable };
  if (author.branch !== branch) return { reason: authorReasons.branch };
  try {
    const cwd = expandHome(author.cwd);
    if (await uncommitted(cwd)) return { reason: authorReasons.dirty };
    const head = await git(cwd, "rev-parse", "HEAD");
    if (
      (await notOnOrigin(cwd, head)) &&
      !(await services.readBranch(project.repository, branch, head, "fresh"))
        .pushed
    )
      return { reason: authorReasons.unsent };
  } catch {
    return { reason: authorReasons.unreadable };
  }
  return { id: author.id };
}

// What differs for a launch that was approved earlier.
export type Planning = {
  // Checks everything and starts nothing.
  check?: true;
  // Runs just before the start, with no wait in between, and again when a tool
  // made the launch wait for its turn. A reason refuses it.
  gate?: () => string | undefined;
  // The owner asked to send the prompt as it was approved.
  asApproved?: true;
  // The bot was checked when the owner approved it. It may have changed since.
  approvedBot?: boolean;
  // Ducky starts it without a click.
  planned?: true;
  // When the owner clicked.
  askedAt?: string;
};

// Requests that this process still runs. One can wait minutes for its turn.
const running = new Set<string>();

// Why this launch cannot join its comparison. `others` are the launches of its project.
function comparisonProblem(
  record: Assignment,
  others: Assignment[],
  catalog: Catalog,
) {
  const id = record.comparison!.id;
  const siblings = others.filter((a) => a.comparison?.id === id);
  if (
    siblings.some(
      (a) =>
        a.taskId !== record.taskId ||
        a.comparison?.commit !== record.comparison!.commit ||
        a.profile !== record.profile ||
        a.instructions !== record.instructions ||
        (a.includeRelated ?? true) !== (record.includeRelated ?? true),
    )
  )
    return "Both agents of a comparison need the same task, commit, job, instructions and related IDs. Start a new comparison.";
  const listed = competitors(id, {
    agents: catalog.agents,
    assignments: siblings,
  });
  const holders = siblings.filter(
    (a) => listed.includes(a) || running.has(a.requestId),
  );
  if (holders.length >= 2)
    return "Both agents of this comparison already started.";
  if (record.botId && holders.some((a) => a.botId === record.botId))
    return "A comparison takes two different bots.";
  const unknown = siblings.find(
    (a) => !holders.includes(a) && catalog.errors.includes(a.orchestrator),
  );
  if (unknown)
    return `Ducky could not check ${toolNames([unknown.orchestrator])}, where an agent of this comparison may be working. Try again when it answers.`;
}

export async function launch(
  services: Services,
  projects: Projects,
  bots: Bots,
  catalog: Catalog,
  directory: () => Promise<Catalog>,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  value: unknown,
  planning: Planning = {},
) {
  const error = (status: number, error: string) => ({
    status,
    body: { error },
  });
  const ok = (assignment: Assignment, accountChanged?: boolean) => ({
    status: 200,
    body: { assignment, accountChanged },
  });
  const parsed = approvedLaunch.safeParse(value);
  if (!parsed.success)
    return error(400, "Check the launch options and instructions.");
  const request = parsed.data;
  const {
    requestId,
    projectId,
    taskId,
    prNumber,
    revision,
    profile,
    instructions,
    includeRelated,
    comparison,
    comments,
    prompt,
  } = request;
  const project = findLinked(projects, catalog, projectId);
  if ("status" in project) return project;
  const source = catalog.sources.find(
    (d) => d.project.id === project.sourceId,
  )!;
  const digest = createHash("sha256")
    .update(JSON.stringify(request))
    .digest("hex");
  const replay = () => {
    const previous = projects.previous(requestId, digest);
    if (previous === null)
      return error(409, "This launch ID was already used.");
    if (previous) return ok(previous);
  };
  const existing = replay();
  if (existing) return existing;
  if (
    !prNumber &&
    (revision || profiles.find((p) => p.id === profile)?.requiresPR)
  )
    return error(400, "Select a linked pull request.");
  if (lacksInstructions(request)) return error(400, "Enter instructions.");
  const changedBot =
    !planning.approvedBot && botProblem(request, project.sourceId, bots.list());
  if (changedBot) return error(409, changedBot);
  if (comments && (profile !== "reviewer" || !revision))
    return error(
      400,
      "Only a review of a pull request on a known revision can post comments.",
    );
  const { existingAgentId, worktreeId } = request;
  const findings = profile === "findings-fixer";
  if (findings && (!existingAgentId || !revision || taskId))
    return error(
      400,
      "Send the findings of a pull request to the agent that wrote it.",
    );
  if (worktreeId && (existingAgentId || !prNumber))
    return error(
      400,
      "Only a new agent on a pull request can share a worktree.",
    );
  if (
    existingAgentId &&
    (request.account || request.model || request.reasoning)
  )
    return error(
      400,
      "Existing agents keep their current account, model and reasoning.",
    );
  if (
    comparison &&
    (!taskId ||
      prNumber ||
      existingAgentId ||
      worktreeId ||
      !comparable.some((p) => p.id === profile))
  )
    return error(
      400,
      "A comparison needs a task, a job that writes code, and two new agents.",
    );
  let data: Pick<Snapshot, "tasks" | "prs" | "errors">;
  let pr: PR | undefined;
  if (taskId) {
    const result = await context(services, project, taskId, prNumber ?? null);
    if ("error" in result) return error(result.status, result.error);
    data = result.data;
    if (prNumber && !result.detail.prs.length && result.detail.partial)
      return error(502, unreadPull(result.problem));
    pr = result.detail.prs.find((p) => p.number === prNumber);
  } else {
    if (
      !prNumber ||
      !revision ||
      (!["review-fixer", "conflict-fixer", "findings-fixer"].includes(
        profile,
      ) &&
        !reviews.includes(profile))
    )
      return error(400, "Choose a project PR to review or fix.");
    data = await projectSnapshot(project, catalog);
    let problem: string | undefined;
    const found = await services
      .readOpenPR(project.repository, prNumber)
      .catch((error: unknown) => {
        problem = explain("GitHub", error);
      });
    // An older list must not decide what a change does.
    if (problem) return error(502, unreadPull(problem));
    if (
      !data.prs.some((p) => p.number === prNumber) &&
      !(
        found &&
        (project.tasks.tracker === "github" ||
          data.tasks.some((t) => linksTask(found, t)))
      )
    ) {
      // The task that links it can be in the part that is missing.
      const unread = data.errors[taskErrors[project.tasks.tracker]];
      return planning.planned && unread
        ? error(502, unread)
        : error(404, "Pull request unavailable in this project.");
    }
    pr = found ?? undefined;
  }
  if (findings && pr && pr.headRefOid !== revision)
    return error(409, newCommit);
  if (
    prNumber &&
    (!pr || pr.number !== prNumber || (revision && pr.headRefOid !== revision))
  )
    return error(
      409,
      "Refresh the project and check the pull request revision.",
    );
  if (
    (profile === "review-fixer" || findings) &&
    (!revision || !pr || !canFixFeedback(pr))
  )
    return error(
      409,
      "Feedback fixes require a current head branch in this repository.",
    );
  const conflicts = profile === "conflict-fixer";
  if (conflicts && (!revision || !pr || !canFixFeedback(pr) || !pr.baseRefName))
    return error(
      409,
      "A fix of conflicts requires a current head branch in this repository.",
    );
  // A child that Ducky could not read would be missing from the prompt.
  const partial = data.errors[taskErrors[project.tasks.tracker]];
  if (
    (planning.check || planning.planned) &&
    taskId &&
    request.includeRelated !== false &&
    partial
  )
    return error(
      502,
      "Ducky cannot read every related task, so it cannot plan with their IDs. " +
        partial,
    );
  const checked = findings
    ? await checkFindings(services, project.repository, prNumber!, revision!)
    : undefined;
  if (checked && "error" in checked)
    return error(checked.status, checked.error);
  // The robot comments that the message names.
  let sent = checked && toSend(checked.found);
  const open = sent?.map((t) => t.id);
  const expected = launchPrompt(request, {
    ...data,
    findings: open && [{ url: pr!.url, open, requestId }],
    prs: pr ? [pr] : [],
    agents: [],
    issues: [],
    projects: [project],
  });
  if (expected !== prompt && !planning.asApproved)
    return error(
      409,
      findings
        ? changed
        : "The prompt would now be different. Refresh the task and review it.",
    );
  if (comments) {
    let problem = "";
    const current = await services
      .readCommenter(project.repository)
      .catch((error: unknown) => {
        problem = explain("GitHub", error);
      });
    if (!current) return error(502, unreadCommenter + " " + problem);
    if (
      current.account !== comments.account ||
      current.audience !== comments.audience
    )
      return error(
        409,
        "Your GitHub account or the visibility of the repository changed. Check who can read the comments, then launch again.",
      );
  }
  const orchestrator = services.orchestrators.find(
    (o) => o.id === request.orchestrator,
  );
  const ref = sourceRef(source, request.orchestrator);
  if (!orchestrator || !ref)
    return error(409, unknownProject(request.orchestrator, catalog));
  let account: string | undefined;
  if (!existingAgentId) {
    const chosen = await chooseAccount(
      orchestrator,
      projects,
      project.sourceId,
      request,
      planning.planned,
    );
    if (typeof chosen !== "string") return chosen;
    account = chosen;
  }
  const problem = await validateModel(orchestrator, request, account);
  if (problem) return problem;
  if (planning.check) return { status: 200, body: {} };
  const shared =
    worktreeId ??
    catalog.agents.find((a) => a.id === existingAgentId)?.workspace.id;
  // Reads the pull request again, because it can change while the start waits.
  const checkPull = async () => {
    if (!conflicts && !findings) return;
    let unread = "";
    const now = await services
      .readOpenPR(project.repository, prNumber!)
      .catch((error: unknown) => {
        unread = explain("GitHub", error);
      });
    const problem = unread
      ? "Ducky could not check the pull request. " + unread
      : now?.headRefOid !== revision || now?.baseRefName !== pr!.baseRefName
        ? "The pull request changed."
        : conflicts &&
          now?.conflicts === false &&
          "GitHub reports no conflict any more.";
    if (problem)
      throw new NotStarted(
        `Nothing was ${findings ? "sent" : "started"}. ${problem} Refresh the project and check the pull request.`,
      );
    if (!findings) return;
    const checked = await checkFindings(
      services,
      project.repository,
      prNumber!,
      revision!,
      open,
    );
    if ("error" in checked) throw new NotStarted(checked.error);
    sent = toSend(checked.found);
  };
  // Only the author gets the findings, and only once.
  const checkAuthor = async () => {
    if (!findings) return;
    const current = await directory();
    const problem = sendProblem(pr!, {
      agents: current.agents,
      assignments: projects
        .allAssignments()
        .filter((a) => a.requestId !== requestId),
      projects: projects.list(),
      errors: toolErrors(current),
    });
    if (problem) throw new NotStarted(problem);
    const author = await findAuthor(
      services,
      projects,
      project,
      current,
      pr!,
      requestId,
    );
    if ("reason" in author)
      throw new NotStarted(
        `The agent that wrote this pull request cannot take the findings now. ${author.reason} Nothing was sent. Try again later, or start a new agent.`,
      );
    if (author.id !== existingAgentId)
      throw new NotStarted(
        "Another agent wrote this pull request. Nothing was sent. Refresh the page and check who gets the findings.",
      );
  };
  const begin = async () => {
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
        return error(409, "An agent is already fixing this pull request.");
    }
    await checkAuthor();
    // This request must not make its own agent or worktree look busy.
    const others = () =>
      projects.allAssignments().filter((a) => a.requestId !== requestId);
    const input = {
      ...request,
      account: account!,
      title:
        (taskId ? taskLabel(taskId) : "PR #" + prNumber) +
        " · " +
        launchName(profile),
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
        const now = findLinked(projects, current, project.id);
        if ("status" in now) return now;
        if (current.errors.length)
          return error(
            409,
            uncheckedTools(current, ", where this checkout may be busy"),
          );
        const target = (
          await readyAgents(projects, project, current, others())
        ).find(
          (a) =>
            a.id === existingAgentId &&
            a.workspace?.id === shared &&
            a.orchestrator === request.orchestrator &&
            a.provider === request.provider,
        );
        if (!target?.cwd || !(await cleanCheckout(target.cwd)))
          return error(
            409,
            "Select an idle project agent with a clean checkout.",
          );
        return target;
      };
      const target = await readAgent();
      if ("status" in target && "body" in target) return target;
      previousUpdate = target.updatedAt;
      account = target.account ?? projects.agentAccount(target.id);
      const ready = async () => {
        const now = await readAgent().catch(() => undefined);
        if (!now || "body" in now || now.updatedAt !== target.updatedAt)
          throw new NotStarted(
            "This agent or its checkout changed while the message waited. Ducky sent nothing.",
          );
        await checkAuthor();
        await checkPull();
        record.findings = sent;
        restartClock();
      };
      start = async () => ({
        ...(await orchestrator.send(
          { ...target, account },
          request.prompt,
          ready,
        )),
        agentId: target.id,
        workspaceId: target.workspace?.id,
      });
    } else if (worktreeId) {
      const find = async () => {
        const found = await findWorktree(
          await directory(),
          project.sourceId,
          pr!,
          request.orchestrator,
          others(),
          projects.publications(),
        );
        if ("reason" in found)
          throw new NotStarted("Nothing was started. " + found.reason);
        if (found.id !== worktreeId)
          throw new NotStarted(
            "Nothing was started. The branch is in another worktree now.",
          );
        return found;
      };
      const { handle, agents } = await find();
      agentsBefore = agents;
      const ready = async () => {
        record.agentsBefore = (await find()).agents;
        await checkPull();
        restartClock();
      };
      start = async () => ({
        ...(await orchestrator.launchIn(handle, input, ready)),
        workspaceId: worktreeId,
      });
    } else {
      const base = await defaultBranch(source.project.id);
      if (!base)
        return error(409, "Set origin/HEAD before launching a worktree.");
      if (
        comparison &&
        !(await git(
          source.project.id,
          ...["merge-base", "--is-ancestor", comparison.commit, base],
        ).then(
          () => true,
          () => false,
        ))
      )
        return error(
          409,
          "The commit of this comparison is not on the default branch. Start a new comparison.",
        );
      start = () =>
        orchestrator.launch(
          ref,
          comparison?.commit ?? base,
          launchBranch(requestId),
          input,
          async () => {
            await checkPull();
            const refusal = planning.gate?.();
            if (refusal) throw new NotStarted(refusal);
            restartClock();
          },
        );
    }
    await checkPull();
    if (!projects.enabled().has(project.sourceId))
      return error(404, "Project disabled.");
    const refusal = planning.gate?.();
    if (refusal) return error(409, refusal);
    const record: Assignment = {
      requestId,
      projectId,
      taskId,
      botId: request.bot?.id,
      profile,
      orchestrator: request.orchestrator,
      provider: request.provider,
      model: request.model,
      reasoning: request.reasoning,
      prNumber,
      revision,
      existingAgentId,
      worktreeId,
      previousUpdate,
      agentsBefore,
      ...(comparison && { comparison, instructions, includeRelated }),
      createdAt: new Date().toISOString(),
      askedAt: planning.askedAt,
      status: "uncertain",
      planned: planning.planned,
      findings: sent,
    };
    // The wait does not count in the time that a tool has to list the agent.
    const restartClock = () => {
      record.createdAt = new Date().toISOString();
      projects.confirm(record);
    };
    // No await until the reservation, so two requests cannot take the same place.
    const conflict =
      comparison &&
      comparisonProblem(
        record,
        projects
          .assignments(projectId)
          .filter((a) => a.requestId !== requestId),
        catalog,
      );
    if (conflict) return error(409, conflict);
    if (!projects.reserve(record, digest))
      return replay() ?? error(409, "Refresh the launch history.");
    running.add(requestId);
    try {
      const { account: used, ...launched } = await start();
      const confirmed: Assignment = {
        ...record,
        ...launched,
        status: "started",
      };
      projects.confirm(confirmed);
      projects.rememberAccount(launched.agentId, used);
      return ok(confirmed, used !== account || undefined);
    } catch (problem) {
      if (problem instanceof NotStarted) {
        projects.release(requestId);
        throw problem;
      }
      if (!comparison) return ok(record);
      // A snapshot may have confirmed the launch meanwhile.
      const saved = projects.previous(requestId, digest) ?? record;
      if (saved.status === "uncertain") {
        // The wait does not count in the time that a tool has to list the agent.
        saved.createdAt = new Date().toISOString();
        projects.confirm(saved);
      }
      return ok(saved);
    } finally {
      running.delete(requestId);
    }
  };
  const turn = () => (shared ? alone(shared, begin) : begin());
  // Two projects can share a repository, so the pull request has its own turn.
  return (
    conflicts || findings
      ? alone(`${project.repository.toLowerCase()}#${prNumber}`, turn)
      : turn()
  ).catch((problem) => {
    if (problem instanceof NotStarted)
      return error(
        planning.planned && problem.temporary ? 502 : 409,
        problem.message,
      );
    throw problem;
  });
}
