import { isLaunchBranch, isNumbered, launchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { resumedState } from "../shared/workflows-runs.ts";
import { opensItself } from "../shared/workflows-steps.ts";
import { type Catalog, countHere } from "./orchestrators/index.ts";
import { ok } from "./route.ts";
import { type Services } from "./services.ts";
import { askedIn } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { blockedAt, pending, wait } from "./turns.ts";
import { type Turns } from "./workflows-agents.ts";
import { changed, noWork } from "./workflows-states.ts";
import {
  type Decision,
  type Facts,
  type Pull,
  type Turn,
} from "./workflows-types.ts";

// The steps of the code and of its pull request.
export function followPull(run: Run, facts: Facts): Decision {
  const { next, state } = run;
  const { turns } = facts;
  const at = "step" in state ? state.step : "code";
  const pull = facts.pull === "unread" ? undefined : facts.pull;
  // The message goes to the agent that wrote the code.
  const asked = turns.open.kind !== "none";
  const code = asked ? turns.open : turns.code;
  const step = pull
    ? next.review
      ? "review"
      : "open"
    : asked || at === "open"
      ? "open"
      : "code";
  // With its pull request open, how it ended says nothing more. Its owner can have
  // opened it since the stop.
  const past =
    code.kind === "unsure" ||
    (code.kind === "lost" && (code.gone || (!!run.resumed && !code.hidden)));
  const held =
    !(pull && past) && pending(run, step, code, asked ? "open" : "code");
  if (held) return held;
  if (!pull) {
    // Its agent opens the pull request itself, and the code service can show it late.
    // Without this wait, Ducky would ask for another one.
    if (opensItself(run) && !asked && "rested" in code && !code.rested)
      return wait("open");
    if (!next.open || asked) {
      // The code service can show a new pull request late. While the owner is asked,
      // nothing happened since.
      if (
        at === "open" &&
        !("you" in state) &&
        !("rested" in code && code.rested)
      )
        return wait("open");
      if (!asked) {
        if (facts.work !== "none") return wait("open", "Choose Open PR.", true);
        // It can have opened the pull request itself.
        return "rested" in code && code.rested
          ? blockedAt("code", code, wait("open", noWork, true))
          : wait("open");
      }
      const next = wait(
        "open",
        "The agent opened no pull request. Read its answer.",
        true,
      );
      return "rested" in code && code.rested
        ? blockedAt("open", code, next)
        : next;
    }
    return { kind: "start", step: "open" };
  }
  if (pull.draft)
    return wait(
      "open",
      `#${pull.number} is a draft. Mark it ready for review.`,
      true,
    );
  return next.review
    ? { kind: "start", step: "review", pull, findings: [] }
    : { kind: "ready" };
}

export function createPulls(
  services: Services,
  stores: Stores,
  turnOf: Turns["turnOf"],
) {
  const { projects, workflows } = stores;

  // The local branches that can be the one of the launch. Without any, the name that
  // Ducky asked for.
  async function branchesFor(
    { id }: Run,
    sourceId: string,
    // Every branch of the folder, when the caller has them.
    all?: string[],
  ): Promise<string[]> {
    const asked = launchBranch(id);
    const found =
      all?.filter((branch) => isNumbered(asked, branch)) ??
      (await services.git.branchesOf(sourceId, asked));
    if (found.length > 1) return found;
    const [branch = asked] = found;
    const place = projects.assignment(id)?.workspaceId;
    if (branch === asked || !place) return [branch];
    const tree = (await services.git.worktrees(sourceId)).get(place);
    // The agent is on another branch, so somebody else made this one.
    return [tree?.branch && tree.branch !== branch ? asked : branch];
  }

  // Only the branch of this workflow leads to its pull request. Without a branch, only a
  // pull request that is already known is read.
  async function readPull(
    run: Run,
    repository: string,
    branch: string | undefined,
  ): Promise<Pull | undefined> {
    const { id, pull, checks } = run;
    let known = pull;
    if (!known) {
      if (!branch) return;
      let problem: unknown;
      const found = await services
        // Its agent can open one just after an answer without any.
        .readOutcomes(
          repository,
          [branch],
          opensItself(run) ? "fresh" : (error) => (problem = error),
        )
        .get(branch)!;
      if (problem) throw problem;
      const last =
        found.find((p) => p.state === "OPEN") ??
        found.toSorted((a, b) => b.number - a.number).at(0);
      if (!last || last.state !== "OPEN") return last;
      known = last;
    }
    const { number, url } = known;
    let pr = await services.readOpenPR(repository, number);
    if (!pr) {
      const state = await services.readPRState(url);
      if (state === "OPEN") throw Error("Incomplete answer");
      // Only a check has to know which commit was merged.
      const head =
        state === "MERGED" && checks
          ? (await services.readMergeFacts(repository, number)).head
          : undefined;
      return { number, url, state, head };
    }
    // Its pull request was known already, so the owner gave its branch another name there.
    if (
      pull &&
      pr.isCrossRepository === false &&
      !isLaunchBranch(id, pr.branch)
    )
      pr = await keepRenamed(run, repository, branch, pr);
    if (
      !isLaunchBranch(id, pr.branch) ||
      pr.isCrossRepository !== false ||
      !pr.headRefOid
    )
      throw Error("Another pull request");
    return {
      ...{ number, url, state: "OPEN", head: pr.headRefOid, draft: pr.draft },
      ...{ branch: pr.branch, conflicts: pr.conflicts },
      ...{ base: pr.baseRefOid, into: pr.baseRefName, ci: pr.ci },
      intoDefault: pr.intoDefault,
    };
  }

  // For work from before Ducky kept two names, whose branch has no record.
  async function keepRenamed(
    { id, projectId }: Run,
    repository: string,
    local = launchBranch(id),
    pr: PR,
  ): Promise<PR> {
    const { sourceId } = projects.all().find((p) => p.id === projectId)!;
    await services.git.follow(sourceId, local, pr.branch);
    stores.branches.save({
      ...{ launch: id, sourceId, repository, local, refused: [] },
      at: new Date().toISOString(),
      ...stores.branches.of(id),
      ...{ remote: pr.branch, usual: undefined, pulls: [pr.number] },
    });
    return { ...pr, branch: local, remote: pr.branch };
  }

  // The agents that left work, and when each one last did something.
  const left = new Map<string, string>();

  // Whether its first agent left something that a pull request could have.
  async function workOf(
    { id, next }: Run,
    sourceId: string,
    { agents }: Catalog,
  ): Promise<Facts["work"]> {
    const { git } = services;
    const { agentId, workspaceId: path } = projects.assignment(id) ?? {};
    // Only the owner can act now, so Git is not asked at each check.
    const at = agents.find((a) => a.id === agentId)?.updatedAt;
    if (at && left.get(id) === at) return "some";
    try {
      const tree = path && (await git.worktrees(sourceId)).get(path);
      if (!tree) return "unread";
      const found = await Promise.all([
        git.uncommitted(path),
        next.local?.stays
          ? countHere(git, sourceId, tree.head)
          : git.beyondOrigin(path, tree.head),
      ]);
      if (!found.some(Boolean)) return "none";
      if (at) left.set(id, at);
      return "some";
    } catch {
      return "unread";
    }
  }

  // What became of the agent that the owner asked for the pull request with Open PR, after
  // the last message about the findings. It can be another one of the same worktree.
  async function openingByHand(
    { local, next }: Run,
    code: Assignment | undefined,
    catalog: Catalog,
  ): Promise<Turn | undefined> {
    if (!code) return;
    const since = Date.parse(local?.sends?.at(-1)?.at ?? code.createdAt);
    const own = [next.local?.requestId, next.open?.requestId];
    for (const sent of projects.lastPublications().reverse()) {
      if (own.includes(sent.requestId) || Date.parse(sent.createdAt) <= since)
        continue;
      const agent = catalog.agents.find((a) => a.id === sent.agentId);
      if (agent && agent.workspace?.id === code.workspaceId)
        return turnOf(
          { ...askedIn(code, sent), orchestrator: agent.orchestrator },
          catalog,
        );
    }
  }

  // The pull request misses commits of the work, and the owner says that it is right.
  function accept({ dismissed, id, local, state }: Run, head: string) {
    if (dismissed || state.kind !== "waiting" || state.head !== head)
      return changed();
    workflows.change(id, {
      state: resumedState("open"),
      // As with Resume, the owner looked at it.
      restored: undefined,
      local: { ...local, accepted: head },
    });
    return ok();
  }
  return { accept, branchesFor, openingByHand, readPull, workOf };
}

export type Pulls = ReturnType<typeof createPulls>;
