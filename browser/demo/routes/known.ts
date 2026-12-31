import { repositoryOf } from "../../../shared/links.ts";
import { type Known } from "../../../shared/schema/known.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { tasksOf, withSubtasks } from "./projects.ts";

function answer(): Known {
  const data = read();
  // As Ducky, only those that are still linked.
  const projects = (data.projects ?? []).filter((p) =>
    data.sources?.some((s) => s.id === p.sourceId),
  );
  const readAt = new Date().toISOString();
  return {
    version: "demo",
    projects,
    sources: data.sources ?? [],
    unavailable: data.unavailable ?? [],
    bots: data.bots ?? [],
    teams: data.teams ?? [],
    follows: data.follows ?? [],
    starred: data.starred ?? [],
    lists: projects.map((project) => {
      // As in the overview, without the tasks that only the page of a project adds.
      const listed = new Set(tasksOf(project).map((t) => t.id));
      return {
        ...{ projectId: project.id, readAt },
        tasks: withSubtasks(
          data.tasks.filter(
            (t) => listed.has(t.id) && !(t.completed || t.author),
          ),
          data.tasks,
        ),
      };
    }),
    counts: projects.map((project) => ({
      projectId: project.id,
      pulls: {
        count: data.prs.filter(
          (pr) => repositoryOf(pr.url) === project.repository.toLowerCase(),
        ).length,
        readAt,
      },
    })),
    health: data.health ?? [],
  };
}

export const known: Route[] = [{ method: "GET", path: "/api/known", answer }];
