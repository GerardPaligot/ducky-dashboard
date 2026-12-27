import { resourceId } from "../../shared/schema/basics.ts";
import { listFolders } from "../browse.ts";
import { checkFolder, examine, type Chooser } from "../folders.ts";
import { ok, refuse, type Call, type Routes } from "../route.ts";
import { showCommenter } from "./comments.ts";

export const folders: Routes = ({ directory, projects, services }) => {
  const askedIn = ({ query }: Call) => resourceId.safeParse(query.get("path"));
  const noPath = refuse(400, "Enter the path of a folder.");
  const chooserOf = ({ device }: Call): Chooser => ({
    home: services.home,
    device: !!device,
    added: projects.enabled(),
  });
  return [
    {
      method: "GET",
      path: "/api/folder",
      async answer(call) {
        const path = askedIn(call);
        if (!path.success) return noPath;
        return ok(
          await checkFolder(
            services.git,
            await directory(),
            services.orchestrators,
            projects,
            path.data,
            chooserOf(call),
          ),
        );
      },
    },
    {
      // The same answer as for a linked project, before the folder is in Ducky.
      method: "GET",
      path: "/api/folder/commenter",
      async answer(call) {
        const path = askedIn(call);
        if (!path.success) return noPath;
        const { repository } = await examine(
          services.git,
          await directory(),
          path.data,
          chooserOf(call),
        );
        return showCommenter(services, repository);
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
};
