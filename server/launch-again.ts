import { authorReasons } from "../shared/launch.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { hasCode } from "../shared/tasks.ts";
import { codeName } from "../services/index.ts";
import { canShare } from "../shared/workflows-steps.ts";
import { findAuthor } from "./launch-agents.ts";
import { error, type Launching } from "./launch-planning.ts";
import { type CheckedPrompt } from "./launch-prompt.ts";
import { type Subject } from "./launch-subject.ts";
import { accessTo, findLinked } from "./linked.ts";
import { checkFindings, sendProblem, toSend } from "./findings.ts";
import { toolErrors, uncheckedTools } from "./messages.ts";
import { describeAgents, type Catalog } from "./orchestrators/index.ts";
import { NotStarted } from "./refusal.ts";
import { explain } from "./sources/problems.ts";
import {
  findTalk,
  findDesigned,
  findLocal,
  findWorktree,
} from "./worktrees.ts";

// What can change while the start waits, so it is checked again just before.
export function createRechecks(
  launching: Launching,
  { pr }: Subject,
  prompt: CheckedPrompt,
) {
  const {
    services,
    projects,
    workflows,
    request,
    planning,
    job,
    project,
    directory,
  } = launching;
  const {
    requestId,
    projectId,
    prNumber,
    revision,
    profile,
    existingAgentId,
    worktreeId,
  } = request;
  const { checks, fixesHere, findings, conflicts, solving } = job;
  const { local, talk } = planning;

  const { open } = prompt;

  // The project once more, because the answer about it can change while the start waits.
  // A workflow then waits, unless the owner removed the project.
  const findAgain = (current: Catalog) => {
    if (!planning.workflow)
      return findLinked(projects, current, projectId, "act", request);
    const { orchestrator } = request;
    const access = accessTo(
      ...([projects, current, projectId, orchestrator, request] as const),
    );
    return access.kind === "ready"
      ? access.project
      : error(access.kind === "gone" ? 404 : 502, access.reason);
  };
  // Reads the pull request again, because it can change while the start waits.
  const checkPull = async () => {
    if (!solving && !conflicts && !findings) return;
    let unread = "";
    const now = await services
      .readOpenPR(project.repository, prNumber!)
      .catch((error: unknown) => {
        unread = explain(codeName(project.repository), error);
      });
    const problem = unread
      ? "Ducky could not check the pull request. " + unread
      : now?.headRefOid !== revision || now?.baseRefName !== pr!.baseRefName
        ? "The pull request changed."
        : conflicts && now?.conflicts === false
          ? `${codeName(project.repository)} reports no conflict any more.`
          : conflicts &&
            solving &&
            !now?.conflicts &&
            `${codeName(project.repository)} has not decided if it has conflicts.`;
    if (problem)
      throw new NotStarted(
        `Nothing was ${findings ? "sent" : "started"}. ${problem} ${solving ? "Ducky checks it again." : "Refresh the project and check the pull request."}`,
        !!unread || solving,
      );
    if (!findings) return;
    const checked = await checkFindings(
      services,
      project.repository,
      prNumber!,
      revision!,
      open,
    );
    if ("error" in checked)
      throw new NotStarted(checked.error, checked.status === 502);
    prompt.sent = toSend(checked.found);
  };
  // Before a pull request, only Git and the tools say if somebody else works there.
  const checkBranch = async (current: Catalog) => {
    const { branch } = local!;
    if (current.errors.length)
      throw new NotStarted(
        uncheckedTools(current, ", where an agent may work on this branch"),
        true,
      );
    const agents = await describeAgents(current, project.sourceId);
    if (
      agents.some(
        (a) => a.branch === branch && ["running", "waiting"].includes(a.status),
      )
    )
      throw new NotStarted(
        "Another agent works on the branch of this task.",
        true,
      );
    const trees = await services.git.worktrees(project.root);
    const tree = trees.get(local!.place ?? "");
    if (tree?.branch !== branch || tree.head !== revision)
      throw new NotStarted("The branch of this task changed.", true);
  };
  // Only the author gets the findings, and only once. A workflow sends it the conflicts
  // in the same way.
  const toAuthor = findings || (solving && !!existingAgentId && !checks);
  const given = findings ? "findings" : conflicts ? "conflicts" : "work";
  // `listing` is what the tools answered just before. The answer is for the next check,
  // because each listing runs several commands.
  const checkAuthor = async (listing?: Catalog) => {
    if (!toAuthor && !planning.workflow) return listing;
    const current = listing ?? (await directory());
    // An answer that hides the project can hide its agents too.
    const now = findAgain(current);
    if ("status" in now)
      throw new NotStarted(now.body.error, now.status === 502);
    if (local) {
      if (fixesHere) await checkBranch(current);
      return current;
    }
    if (!toAuthor && !solving && profile !== "review-fixer") return current;
    const problem = sendProblem(pr!, {
      agents: current.agents,
      assignments: projects
        .allAssignments()
        .filter((a) => a.requestId !== requestId),
      projects: projects.list(),
      errors: toolErrors(current),
    });
    if (problem) throw new NotStarted(problem, true);
    // An agent that no launch put on this pull request can push to its branch too. A
    // tool that does not answer can hide one.
    if (solving && current.errors.length)
      throw new NotStarted(
        uncheckedTools(current, ", where an agent may work on this branch"),
        true,
      );
    if (
      solving &&
      (await describeAgents(current, project.sourceId)).some(
        (a) =>
          a.branch === pr!.branch && ["running", "waiting"].includes(a.status),
      )
    )
      throw new NotStarted(
        "Another agent works on the branch of this pull request.",
        true,
      );
    if (!toAuthor) return current;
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
        `The agent that wrote this pull request cannot take the ${given} now. ${author.reason} Nothing was sent. Try again later, or start a new agent.`,
        !!current.errors.length ||
          [
            authorReasons.unreadable,
            authorReasons.working,
            authorReasons.occupied,
          ].includes(author.reason),
      );
    if (author.id !== existingAgentId)
      throw new NotStarted(
        `Another agent wrote this pull request. Nothing was sent. Refresh the page and check who gets the ${given}.`,
      );
    return current;
  };
  // This request must not make its own agent or worktree look busy.
  const others = () =>
    projects.allAssignments().filter((a) => a.requestId !== requestId);
  // A reviewer of a workflow works in the worktree of the pull request if it can, and the
  // conversation of a task in the one of its author.
  // Who fixes the findings before the pull request can work nowhere else.
  const share =
    !existingAgentId &&
    (!!talk || (!!planning.workflow && (canShare(request) || fixesHere)));
  // The agents that review the same pull request for this workflow. One that ended, or
  // that got a message, can do other work now.
  const mates = () => {
    const launches = projects.allAssignments();
    const ended = workflows.run(planning.workflow!)?.reviews;
    const asked = new Set(launches.map((a) => a.existingAgentId));
    return new Set(
      launches.flatMap(({ agentId, profile, requestId, workflow }) =>
        agentId &&
        workflow === planning.workflow &&
        profileOf(profile).shares &&
        !ended?.[requestId] &&
        !asked.has(agentId)
          ? agentId
          : [],
      ),
    );
  };
  const findPlace = (current: Catalog) =>
    talk
      ? findTalk(
          services.git,
          current,
          project.root,
          talk.place,
          request.orchestrator,
        )
      : local
        ? findLocal(
            services.git,
            current,
            project.root,
            { ...local, commit: revision! },
            request.orchestrator,
            others(),
            projects.publications(),
            fixesHere ? undefined : mates(),
          )
        : pr
          ? findWorktree(
              services.git,
              current,
              project.root,
              pr,
              request.orchestrator,
              others(),
              projects.publications(),
              share ? mates() : undefined,
            )
          : findDesigned(
              services.git,
              current,
              project.root,
              planning.design?.branchOf ?? requestId,
              worktreeId,
              request.orchestrator,
              others(),
              projects.publications(),
              !hasCode(project),
              planning.early?.start,
            );
  return { checkAuthor, checkPull, findAgain, findPlace, others, share };
}
