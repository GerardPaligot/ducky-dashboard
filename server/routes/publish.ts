import { publish as send } from "../publish.ts";
import { type Routes } from "../route.ts";

export const publish: Routes = ({
  directory,
  linkedAgents,
  projects,
  services,
}) => [
  {
    method: "POST",
    path: "/api/publish",
    answer: ({ value }) =>
      send(
        services,
        projects,
        async () => {
          const catalog = await directory("every");
          return { catalog, ...(await linkedAgents(catalog)) };
        },
        value,
      ),
  },
];
