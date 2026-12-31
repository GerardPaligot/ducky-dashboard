import { repositoryOf } from "../../../shared/links.ts";
import { type Known } from "../../../shared/schema/known.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { tasksOf } from "./projects.ts";

function answer(): Known {
  const data = read();
  const projects = data.projects ?? [];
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
    lists: projects.map((project) => ({
      ...{ projectId: project.id, readAt },
      tasks: tasksOf(project).filter((t) => !t.completed),
    })),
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
