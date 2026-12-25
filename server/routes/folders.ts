import { resourceId } from "../../shared/schema/basics.ts";
import { checkFolder, foldersBeside, onlyKnown } from "../folders.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const folders: Routes = ({ directory, projects, services, view }) => [
  {
    method: "GET",
    path: "/api/folder",
    async answer({ device, query }) {
      const path = resourceId.safeParse(query.get("path"));
      if (!path.success) return refuse(400, "Enter the path of a folder.");
      return ok(
        await checkFolder(
          await directory(),
          services.orchestrators,
          projects,
          path.data,
          !!device,
        ),
      );
    },
  },
  {
    method: "GET",
    path: "/api/folders",
    // The names of the folders of this Mac stay on it.
    access: { only: "mac", refusal: onlyKnown },
    answer: async () => ok(await foldersBeside(await view())),
  },
];
