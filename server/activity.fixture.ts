import { type Snapshot } from "../shared/schema/snapshot.ts";
import { compare as compareNews, type Seen } from "./activity.ts";
import { noNews } from "./open-news.ts";

export type { Seen };

// Compares as with the pages of all the projects of the data open.
export function compare(
  seen: Seen | undefined,
  data: Snapshot,
  closedAs: Parameters<typeof compareNews>[2],
  inDoubt?: Parameters<typeof compareNews>[3],
) {
  const health = data.health ?? [];
  return compareNews(seen, data, closedAs, inDoubt, {
    merged: [],
    open: {
      ...noNews(),
      // A branch is only read for a project.
      projects: [
        ...(data.projects ?? []),
        ...health.map(
          ({ repository }) =>
            ({
              repository,
              sourceId: "",
              tasks: { tracker: "github" },
            }) as never,
        ),
      ],
      tasks: data.tasks,
      taskLists: data.taskLists ?? {},
      health,
    },
  });
}
