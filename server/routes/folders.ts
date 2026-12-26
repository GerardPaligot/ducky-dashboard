import { resourceId } from "../../shared/schema/basics.ts";
import { listFolders } from "../browse.ts";
import { checkFolder } from "../folders.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const folders: Routes = ({ directory, projects, services }) => [
  {
    method: "GET",
    path: "/api/folder",
    async answer({ device, query }) {
      const path = resourceId.safeParse(query.get("path"));
      if (!path.success) return refuse(400, "Enter the path of a folder.");
      return ok(
        await checkFolder(
          services.git,
          await directory(),
          services.orchestrators,
          projects,
          path.data,
          {
            home: services.home,
            device: !!device,
            added: projects.enabled(),
          },
        ),
      );
    },
  },
  {
    method: "GET",
    path: "/api/folders",
    // A paired device gets the same answer as the Mac.
    answer: async ({ query }) =>
      ok(
        await listFolders(
          services.home,
          projects.enabled(),
          query.get("path") ?? undefined,
        ),
      ),
  },
];
