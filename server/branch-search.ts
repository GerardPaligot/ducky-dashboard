import { clicked } from "./refreshes.ts";
import { Paused } from "./sources/gate.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Agent } from "../shared/schema/agents.ts";

// A pull request that somebody else opened has no other sign.
const again = 3_600_000;

export type BranchSearch = ReturnType<typeof createBranchSearch>;

// The open pull requests of the branch of an agent. Ducky saves the answer, and asks the
// code service again only when the agent went on, after some time, or for a click.
export function createBranchSearch(
  services: Pick<Services, "readBranchPRs">,
  { progress }: Pick<Stores, "progress">,
) {
  return async (
    repository: string,
    branch: string,
    { status, updatedAt }: Pick<Agent, "status" | "updatedAt">,
  ): Promise<string[]> => {
    // It changes all the time while the agent works, and its end changes it too.
    const state = status === "running" ? status : updatedAt;
    const saved = progress.branchPulls(repository, branch);
    const since = clicked()?.since ?? 0;
    if (
      saved?.state === state &&
      saved.at >= since &&
      Date.now() - saved.at < again
    )
      return saved.urls;
    const at = Date.now();
    try {
      const urls = await services.readBranchPRs(repository, branch, "fresh");
      progress.rememberBranchPulls(repository, branch, { urls, state, at });
      return urls;
    } catch (error) {
      // What is known stays while its service is paused.
      if (error instanceof Paused && saved) return saved.urls;
      throw error;
    }
  };
}
