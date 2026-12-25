import { repositoryOf } from "../../../shared/links.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { projectOf } from "./projects.ts";

// An open pull request of a project.
export function pullOf(projectId: string, number: string | null) {
  const { repository } = projectOf(projectId);
  const pr = read().prs.find(
    (p) => p.number === Number(number) && repositoryOf(p.url) === repository,
  );
  if (!pr) throw new Refusal(404, "This pull request is not open.");
  return pr;
}

export const pulls: Route[] = [
  {
    method: "POST",
    path: "/api/quiet",
    answer({ value: { url } }: Call<{ url: string }>) {
      change((old) => ({
        ...old,
        prs: old.prs.map((p) =>
          p.url === url ? { ...p, quietHidden: true } : p,
        ),
      }));
    },
  },
];
