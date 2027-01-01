// What the page of a project gets: all of the snapshot about it, with every task and pull
// request of its lists.
import { type Snapshot } from "../shared/schema/snapshot.ts";

export function projectAnswer(whole: Snapshot, page: Snapshot): Snapshot {
  const rows = new Map(whole.agents.map((a) => [a.id, a]));
  const listed = new Set(page.assignments?.map((a) => a.requestId));
  return {
    ...whole,
    projects: whole.projects?.length ? whole.projects : page.projects,
    tasks: page.tasks,
    prs: page.prs,
    pullsReadAt: page.pullsReadAt,
    errors: { ...whole.errors, ...page.errors },
    // Its workflows can have launches that it does not list.
    assignments: [
      ...(page.assignments ?? []),
      ...(whole.assignments ?? []).filter((a) => !listed.has(a.requestId)),
    ],
    agents: page.agents.map((agent) => {
      const known = rows.get(agent.id);
      if (!known) return agent;
      // Read together, so that they agree.
      const { asksInTask, status, unread, updatedAt } = known;
      const { progress, unpushed, unsent, cleared, chat, talk } = known;
      return {
        ...agent,
        ...{ asksInTask, status, unread, updatedAt },
        ...{ progress, unpushed, unsent, cleared, chat, talk },
      };
    }),
  };
}
