// What Ducky already knows of every project, with its age. It reads nothing.
import { createHash } from "node:crypto";
import { type Known } from "../shared/schema/known.ts";
import { hasCode } from "../shared/tasks.ts";
import { type WorktreeList } from "../shared/schema/worktrees.ts";
import { lastHealth, lastLists } from "./lists.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

// What only a look at the agents and their folders says of the projects.
export type Catalogued = Pick<Known, "projects" | "sources" | "unavailable">;

export type LastWorktrees = {
  list: WorktreeList;
  at: (sourceId: string) => number | undefined;
};

// A new read without news does not change the version for this long.
const coarse = 600_000;

const rounded = (key: string, value: unknown) =>
  key === "readAt" && typeof value === "string"
    ? Math.floor(Date.parse(value) / coarse)
    : value;

const iso = (at: number) => new Date(at).toISOString();

export function createKnown(
  services: Pick<Services, "lastListed" | "pullsReadAt">,
  stores: Stores,
  worktrees: () => LastWorktrees | undefined,
) {
  const { bots, pages, projects, stars, team } = stores;
  // From the last refresh of the tasks at work.
  let catalogued: Catalogued = { projects: [], sources: [], unavailable: [] };

  function pullsOf(project: Catalogued["projects"][number]) {
    if (!hasCode(project)) return;
    const readAt = services.pullsReadAt(project.repository);
    if (readAt === undefined) return;
    const { prs } = services.lastListed(
      project.services.tasks.source,
      project.repository,
      [],
    );
    const own = prs.filter((pr) => pr.mine || pr.reviewRequestedFromMe);
    return { count: own.length, readAt: iso(readAt) };
  }

  function answer(): Known {
    const linked = new Set(projects.list().map((p) => p.id));
    const shown = catalogued.projects.filter((p) => linked.has(p.id));
    const lists = lastLists({ pages });
    const health = lastHealth({ pages });
    const checked = worktrees();
    const rest = {
      ...catalogued,
      projects: shown,
      bots: bots.list(),
      teams: team.teams(),
      follows: team.follows(),
      starred: stars.list(),
      lists: shown.flatMap(({ id }) => {
        const list = lists.get(id);
        return list
          ? [
              {
                ...{ projectId: id, readAt: iso(list.at) },
                // Other people's issues are only in their project.
                tasks: list.value.filter((t) => !(t.completed || t.author)),
              },
            ]
          : [];
      }),
      counts: shown.map((project) => {
        const at = checked?.at(project.sourceId);
        return {
          projectId: project.id,
          pulls: pullsOf(project),
          worktrees:
            checked && at !== undefined
              ? {
                  count: checked.list.worktrees.filter(
                    (w) => w.project === project.name,
                  ).length,
                  readAt: iso(at),
                }
              : undefined,
        };
      }),
      health: [
        ...new Set(shown.map((p) => p.repository.toLowerCase())),
      ].flatMap((repository) => health.get(repository)?.value ?? []),
    };
    const version = createHash("sha256")
      .update(JSON.stringify(rest, rounded))
      .digest("hex")
      .slice(0, 16);
    return { version, ...rest };
  }

  return {
    answer,
    remember(next: Catalogued) {
      catalogued = next;
    },
  };
}
