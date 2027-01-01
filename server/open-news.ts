// What the projects whose page is open say that is news: their new tasks, the owner's pull
// requests and the default branch. It reads nothing.
import { type Health } from "../shared/schema/health.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { listKey } from "../shared/tasks.ts";

export type OpenNews = {
  projects: NonNullable<Snapshot["projects"]>;
  // Only those of the owner.
  prs: PR[];
  tasks: Snapshot["tasks"];
  taskLists: NonNullable<Snapshot["taskLists"]>;
  health: Health[];
  // By project, for each list that was read in full and without a problem: the owner's pull
  // requests and those that ask for their review.
  pulls: Record<string, PR[]>;
};

export type OpenPage = {
  projectId: string;
  // When the page opened.
  since: number;
  // The last full refresh of the project.
  answer: Snapshot;
};

export const noNews = (): OpenNews => ({
  ...{ projects: [], prs: [], tasks: [], taskLists: {}, health: [], pulls: {} },
});

// A part that was read before the page opened says nothing yet. A list from the last time
// the page was open would give every task of the time between as news.
export function openNews(pages: OpenPage[]): OpenNews {
  const news = noNews();
  for (const { projectId, since, answer } of pages) {
    const project = answer.projects?.find((p) => p.id === projectId);
    if (!project) continue;
    news.projects.push(project);
    const isNew = (at: string | undefined) =>
      at !== undefined && Date.parse(at) >= since;
    // When the answer read this list, not when some read did.
    const use = (role: "tasks" | "code") =>
      project.uses?.find((used) => used.role === role);
    const readAt = (role: "tasks" | "code") => use(role)?.readAt;
    const listed = answer.taskLists?.[listKey(project)];
    if (listed && isNew(readAt("tasks"))) {
      news.taskLists[listKey(project)] = listed;
      const own = new Set(listed);
      news.tasks.push(...answer.tasks.filter((t) => own.has(t.id)));
    }
    if (isNew(readAt("code"))) {
      news.prs.push(...answer.prs.filter((pr) => pr.mine));
      // A list that failed can be empty, and then nothing would be left of it.
      if (!use("code")!.problem && !use("code")!.pausedAt)
        news.pulls[projectId] = answer.prs.filter(
          (pr) => pr.mine || pr.reviewRequestedFromMe,
        );
    }
    news.health.push(...(answer.health ?? []).filter((h) => isNew(h.readAt)));
  }
  return news;
}
