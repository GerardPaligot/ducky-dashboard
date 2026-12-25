import { authorReasons, eligibleAgents } from "../../../shared/launch.ts";
import { repositoryOf } from "../../../shared/links.ts";
import { type AuthorOffer } from "../../../shared/schema/conflicts.ts";
import { type LaunchRequest } from "../../../shared/schema/launch.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { ago } from "../data/basics.ts";
import { type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { pullOf } from "./pulls.ts";

// The agent of a launch pushed its work and ended.
export const finishPush = (
  { requestId, projectId, prNumber }: LaunchRequest,
  pushed: Partial<PR>,
) =>
  change((old) => {
    const { repository } = old.projects!.find((p) => p.id === projectId)!;
    const updatedAt = ago(0);
    return {
      ...old,
      agents: old.agents.map((a) =>
        a.launchId === requestId
          ? { ...a, status: "done", stage: "Done", unread: true, updatedAt }
          : a,
      ),
      assignments: old.assignments!.map((a) =>
        a.requestId === requestId ? { ...a, ended: true } : a,
      ),
      prs: old.prs.map((p) =>
        p.number === prNumber && repositoryOf(p.url) === repository
          ? { ...p, headRefOid: "b".repeat(40), updatedAt, ...pushed }
          : p,
      ),
    };
  });

export const conflicts: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/author",
    answer({ params, query }): AuthorOffer {
      const data = read();
      const { branch } = pullOf(params.id, query.get("pr"));
      const author = data.agents.find((a) => a.branch === branch);
      if (!author) return { reason: authorReasons.unknown };
      if (["running", "waiting"].includes(author.status))
        return { reason: authorReasons.working };
      return eligibleAgents(data, params.id).some((a) => a.id === author.id)
        ? { id: author.id }
        : { reason: authorReasons.unavailable };
    },
  },
];
