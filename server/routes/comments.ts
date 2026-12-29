import { codeName } from "../../services/index.ts";
import { unreadCommenter } from "../../shared/launch.ts";
import { ok, refuse, type Answer, type Routes } from "../route.ts";
import { type Services } from "../services.ts";
import { explain } from "../sources/problems.ts";

export const showCommenter = (
  { readCommenter }: Pick<Services, "readCommenter">,
  repository: string,
): Promise<Answer> =>
  readCommenter(repository).then(ok, (error) =>
    refuse(
      502,
      unreadCommenter(repository) + " " + explain(codeName(repository), error),
    ),
  );

export const comments: Routes = ({ findProject, services }) => [
  {
    method: "GET",
    path: "/api/projects/:id/commenter",
    async answer({ params }) {
      const found = await findProject(params.id);
      return "status" in found
        ? found
        : showCommenter(services, found.project.repository);
    },
  },
];
